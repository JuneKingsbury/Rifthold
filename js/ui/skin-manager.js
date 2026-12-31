import { EQUIPMENT_OVERLAY_OFFSETS, RENDER_CONFIG } from '../core/config.js';

// The sprite skin every player starts on. ASCII is only ever an explicit choice
// in the skin dropdown: defaults, resets and fallbacks all land here.
export const DEFAULT_SKIN = '16x16_tiny_world';

export class SkinManager {
    constructor() {
        this._sprites = new Map();
        this._skinNames = ['ascii'];
        this._activeSkin = 'ascii';
        this._humanBodyCount = 0;
        this._nymphBodyCount = 0;
        this._ferinBodyCount = 0;
        this._kobalosBodyCount = 0;
        this._bufosBodyCount = 0;
        this._hairCount = 0;
        this._shirtCount = 0;
        this._compositeCache = new Map();
    }

    get isActive() {
        return this._activeSkin !== 'ascii' && this._sprites.size > 0;
    }

    get activeSkin() {
        return this._activeSkin;
    }

    get humanBodyCount() { return this._humanBodyCount; }
    get nymphBodyCount() { return this._nymphBodyCount; }
    get ferinBodyCount() { return this._ferinBodyCount; }
    get kobalosBodyCount() { return this._kobalosBodyCount; }
    get bufosBodyCount() { return this._bufosBodyCount; }
    get hairCount() { return this._hairCount; }
    get shirtCount() { return this._shirtCount; }

    getSkinNames() {
        return this._skinNames;
    }

    async init() {
        if (this._initialized) return;
        this._initialized = true;
        const discovered = await this._discoverSkins();
        if (discovered.length > 0) {
            this._skinNames = ['ascii', ...discovered];
        } else {
            try {
                const resp = await fetch('skins/index.json');
                if (resp.ok) {
                    const names = await resp.json();
                    this._skinNames = names;
                }
            } catch (e) {
                // index.json missing or malformed.
            }
        }
        // Always offer the default skin, even if discovery failed, so the
        // dropdown never ends up with ASCII as its only (and so chosen) option.
        if (!this._skinNames.includes(DEFAULT_SKIN)) this._skinNames.push(DEFAULT_SKIN);
    }

    async _discoverSkins() {
        try {
            const resp = await fetch('skins/');
            if (!resp.ok) return [];
            const ct = resp.headers.get('content-type') || '';
            if (!ct.includes('text/html')) return [];
            const html = await resp.text();
            if (!html.includes('.skin.zip')) return [];
            const matches = html.match(/[a-zA-Z0-9][\w.-]*\.skin\.zip/g) || [];
            const names = [...new Set(matches.map(m => m.replace('.skin.zip', '')))];
            return names.sort();
        } catch (e) {
            return [];
        }
    }

    // Overlapping switches: each call takes a token and only the latest one may
    // swap in its sprites, so a slow earlier load can't win. A failed load
    // keeps the previous skin active.
    // Resolves true when skinName became the active skin, false when loading
    // failed or a newer switchSkin call superseded this one.
    async switchSkin(skinName) {
        const token = this._switchToken = (this._switchToken || 0) + 1;
        if (skinName === 'ascii') {
            this._sprites.clear();
            this._activeSkin = 'ascii';
            this._humanBodyCount = 0;
            this._nymphBodyCount = 0;
            this._ferinBodyCount = 0;
            this._kobalosBodyCount = 0;
            this._bufosBodyCount = 0;
            this._hairCount = 0;
            this._shirtCount = 0;
            this._itemDataURLCache = null;
            this._compositeCache.clear();
            return true;
        }
        const loaded = await this._loadSkin(skinName, token);
        if (!loaded || token !== this._switchToken) return false;
        await this.loadModSprites();
        if (token !== this._switchToken) return false;
        this._activeSkin = skinName;
        this._itemDataURLCache = null;
        this._compositeCache.clear();
        return true;
    }

    async loadModSprites() {
        let pending;
        try {
            const mod = await import('../core/mod-loader.js');
            pending = mod.pendingModSprites;
        } catch { return; }
        if (!pending || !pending.length) return;

        const loadPromises = [];
        for (const { spritesBase, modDirHandle } of pending) {
            const manifestLoader = modDirHandle
                ? modDirHandle.getDirectoryHandle('assets').then(d => d.getFileHandle('sprites.json')).then(f => f.getFile()).then(f => f.text()).then(t => JSON.parse(t)).catch(() => null)
                : fetch(`${spritesBase}.json`).then(r => r.ok ? r.json() : null).catch(() => null);

            loadPromises.push(
                manifestLoader.then(async manifest => {
                    if (!manifest) return;
                    const imgLoads = [];
                    for (const [category, keys] of Object.entries(manifest)) {
                        for (const key of keys) {
                            const urlPromise = modDirHandle
                                ? modDirHandle.getDirectoryHandle('assets').then(d => d.getDirectoryHandle('sprites')).then(d => d.getDirectoryHandle(category)).then(d => d.getFileHandle(`${key}.png`)).then(f => f.getFile()).then(f => URL.createObjectURL(f)).catch(() => null)
                                : Promise.resolve(`${spritesBase}/${category}/${key}.png`);
                            imgLoads.push(
                                urlPromise.then(async url => {
                                    if (!url) return;
                                    const img = await this._loadImage(url);
                                    // Decoded images stay usable after the blob URL is revoked.
                                    if (modDirHandle) URL.revokeObjectURL(url);
                                    if (img) this._sprites.set(`${category}:${key}`, img);
                                }).catch(() => {})
                            );
                        }
                    }
                    await Promise.all(imgLoads);
                }).catch(() => {})
            );
        }
        await Promise.all(loadPromises);
        this._compositeCache.clear();
    }

    getSprite(category, key) {
        return this._sprites.get(category + ':' + key) || null;
    }

    // A sprite for a piece that faces `facing` ('south', 'west', 'north' or
    // 'east'). The base `<key>` sprite faces south. Other facings use
    // `<key>_<facing>`. A missing `_west` mirrors `_east`, so artists usually draw
    // three sprites. Anything else missing falls back to the base sprite.
    getFacingSprite(category, key, facing) {
        if (facing && facing !== 'south') {
            const own = this.getSprite(category, key + '_' + facing);
            if (own) return own;
            if (facing === 'west') {
                const east = this.getSprite(category, key + '_east');
                if (east) return this._getMirrored(east);
            }
        }
        return this.getSprite(category, key);
    }

    // A horizontally flipped copy of a sprite, made once per source image. Keyed
    // weakly on the image, so a skin switch (new images) needs no cache reset.
    _getMirrored(img) {
        const cache = this._mirrorCache || (this._mirrorCache = new WeakMap());
        let canvas = cache.get(img);
        if (!canvas) {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.translate(w, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(img, 0, 0);
            cache.set(img, canvas);
        }
        return canvas;
    }

    getItemSprite(itemKey) {
        return this._sprites.get('items:' + itemKey) || null;
    }

    // Composites a transparent floor sprite (e.g. a gravel/brick path) over the
    // ground sprite it sits on, so the terrain shows through the parts of the
    // path PNG that are left transparent. groundKey distinguishes ground variants
    // (terrain type, season, snow) that would otherwise collide in the cache
    // under the same floorKey. Returns null if the floor has no sprite art,
    // matching the plain getSprite('floors', ...) miss behavior.
    getFloorOverGroundSprite(floorKey, groundKey, groundSprite) {
        const floorSprite = this.getSprite('floors', floorKey);
        if (!floorSprite) return null;
        if (!groundSprite) return floorSprite;

        const cacheKey = `floorover:${floorKey}:${groundKey}`;
        const cached = this._compositeCache.get(cacheKey);
        if (cached) return cached;

        const w = floorSprite.width || floorSprite.naturalWidth || 16;
        const h = floorSprite.height || floorSprite.naturalHeight || 16;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(groundSprite, 0, 0, w, h);
        ctx.drawImage(floorSprite, 0, 0, w, h);

        if (this._compositeCache.size > 200) this._compositeCache.clear();
        this._compositeCache.set(cacheKey, canvas);
        return canvas;
    }

    getMaterialSprite(materialKey) {
        return this._sprites.get('materials:' + materialKey) || null;
    }

    getItemSpriteDataURL(itemKey) {
        if (!this._itemDataURLCache) this._itemDataURLCache = new Map();
        if (this._itemDataURLCache.has(itemKey)) return this._itemDataURLCache.get(itemKey);
        const sprite = this.getItemSprite(itemKey) || this.getMaterialSprite(itemKey);
        if (!sprite) { this._itemDataURLCache.set(itemKey, null); return null; }
        const c = document.createElement('canvas');
        c.width = sprite.width || sprite.naturalWidth || 16;
        c.height = sprite.height || sprite.naturalHeight || 16;
        const ctx = c.getContext('2d');
        ctx.drawImage(sprite, 0, 0);
        const url = c.toDataURL('image/png');
        this._itemDataURLCache.set(itemKey, url);
        return url;
    }

    // Returns a composited canvas (body + hair + tinted shirt) for a colonist,
    // or null if the active pack has no body sprites (ASCII mode).
    // bodyVariant/hairVariant/shirtVariant are 1-based. Missing/0 falls back to 1.
    _addOutline(canvas, color) {
        const w = canvas.width;
        const h = canvas.height;
        const src = canvas.getContext('2d').getImageData(0, 0, w, h);
        const out = document.createElement('canvas');
        out.width = w + 2;
        out.height = h + 2;
        const ctx = out.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        const dst = ctx.getImageData(0, 0, w + 2, h + 2);
        const d = dst.data;
        const s = src.data;
        // Parse outline color
        const tmp = document.createElement('canvas');
        tmp.width = tmp.height = 1;
        const tc = tmp.getContext('2d');
        tc.fillStyle = color;
        tc.fillRect(0, 0, 1, 1);
        const cd = tc.getImageData(0, 0, 1, 1).data;
        const [or, og, ob] = [cd[0], cd[1], cd[2]];
        // Check opacity of source pixel (offset +1 in dst space)
        const opaque = (x, y) => x >= 0 && x < w && y >= 0 && y < h && s[(y * w + x) * 4 + 3] > 0;
        for (let y = 0; y < h + 2; y++) {
            for (let x = 0; x < w + 2; x++) {
                const sx = x - 1, sy = y - 1;
                if (opaque(sx, sy)) continue;
                if (opaque(sx - 1, sy) || opaque(sx + 1, sy) || opaque(sx, sy - 1) || opaque(sx, sy + 1)) {
                    const i = (y * (w + 2) + x) * 4;
                    d[i] = or; d[i + 1] = og; d[i + 2] = ob; d[i + 3] = 255;
                }
            }
        }
        ctx.putImageData(dst, 0, 0);
        ctx.drawImage(canvas, 1, 1);
        return out;
    }

    // Applies the standard colonist outline (nameColor when highlighted, else black),
    // plus an additional purple ring around the whole sprite when the colonist is
    // drafted, so drafted colonists read as combat-ready without a separate sprite.
    _finishColonistOutline(canvas, drafted, nameColor, highlight) {
        const inner = highlight && nameColor ? this._addOutline(canvas, nameColor) : this._addOutline(canvas, '#000000');
        if (!drafted) return inner;
        return this._addOutline(inner, RENDER_CONFIG.draftedOutlineColor);
    }

    getColonistSprite(colonistId, drafted, race, bodyVariant, hairVariant, shirtVariant, nameColor, highlight, outline = true) {
        // Cache the outlined result. This is the un-equipped display path (called by
        // getCompositedColonistSprite when a colonist wears no equipment), which
        // otherwise rebuilt a canvas and re-ran the per-pixel _addOutline loop every
        // frame for every visible colonist. The outline=false path is skipped here:
        // it is only used as the composite base, which caches its own final result.
        // Shares _compositeCache (and its 200-entry cap + clear() calls); a distinct
        // "base:" prefix keeps these keys from colliding with equipment composites.
        let baseCacheKey = null;
        if (outline) {
            baseCacheKey = `base:${colonistId}:${drafted}:${race || ''}:${bodyVariant || ''}:${hairVariant || ''}:${shirtVariant || ''}:${nameColor || ''}${highlight ? ':hl' : ''}`;
            const hit = this._compositeCache.get(baseCacheKey);
            if (hit) return hit;
        }

        let bodyCount = 0;
        if (race === 'nymph') {
            bodyCount = this._nymphBodyCount;
        }
        else if (race === 'ferin') {
            bodyCount = this._ferinBodyCount;
        }
        else if (race === 'kobalos') {
            bodyCount = this._kobalosBodyCount;
        }
        else if (race === 'bufos') {
            bodyCount = this._bufosBodyCount;
        }
        else if (race === 'human' || !race) {
            bodyCount = this._humanBodyCount;
        }
        else {
            // Mod race: count body sprites dynamically.
            let n = 0;
            while (this._sprites.has(`entities:colonist_${race}_body_${n + 1}`)) n++;
            bodyCount = n > 0 ? n : this._humanBodyCount;
        }
        if (bodyCount <= 0) return null;

        const bIdx = (bodyVariant && bodyVariant > 0) ? ((bodyVariant - 1) % bodyCount) + 1 : 1;
        const body = this._sprites.get(`entities:colonist_${race}_body_` + bIdx);
        if (!body) return null;

        const cw = body.width || body.naturalWidth || 16;
        const ch = body.height || body.naturalHeight || 16;
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(body, 0, 0, cw, ch);

        if (this._hairCount > 0) {
            const hIdx = (hairVariant && hairVariant > 0) ? ((hairVariant - 1) % this._hairCount) + 1 : 1;
            const hair = this._sprites.get('entities:colonist_hair_' + hIdx);
            if (hair) ctx.drawImage(hair, 0, 0, cw, ch);
        }

        if (this._shirtCount > 0 && nameColor) {
            const sIdx = (shirtVariant && shirtVariant > 0) ? ((shirtVariant - 1) % this._shirtCount) + 1 : 1;
            const shirt = this._sprites.get('entities:colonist_shirt_' + sIdx);
            if (shirt) {
                const tinted = this._tintSprite(shirt, nameColor, cw, ch);
                ctx.drawImage(tinted, 0, 0, cw, ch);
            }
        }

        if (outline) {
            const result = this._finishColonistOutline(canvas, drafted, nameColor, highlight);
            if (this._compositeCache.size > 200) this._compositeCache.clear();
            this._compositeCache.set(baseCacheKey, result);
            return result;
        }
        else {
            return canvas;
        }
    }

    _tintSprite(sprite, color, w, h) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(sprite, 0, 0, w, h);
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(sprite, 0, 0, w, h);
        return c;
    }

    getColonistSleepingSprite() {
        return this._sprites.get('entities:colonist_sleeping') || null;
    }

    getCompositedColonistSprite(colonistId, drafted, race, armorKey, helmetKey, bodyVariant, hairVariant, shirtVariant, nameColor, weaponKey, toolKey, clothesKey, highlight) {
        if (!armorKey && !helmetKey && !weaponKey && !toolKey && !clothesKey) return this.getColonistSprite(colonistId, drafted, race, bodyVariant, hairVariant, shirtVariant, nameColor, highlight);

        const cacheKey = `${colonistId}:${drafted}:${bodyVariant || ''}:${hairVariant || ''}:${shirtVariant || ''}:${nameColor || ''}:${armorKey || ''}:${helmetKey || ''}:${clothesKey || ''}:${weaponKey || ''}:${toolKey || ''}${highlight ? ':hl' : ''}`;
        if (this._compositeCache.has(cacheKey)) return this._compositeCache.get(cacheKey);

        const base = this.getColonistSprite(colonistId, drafted, race, bodyVariant, hairVariant, shirtVariant, nameColor, highlight, false);
        if (!base) return null;

        const clothesSprite = clothesKey ? this._sprites.get('equipment_worn:' + clothesKey) : null;
        const armorSprite = armorKey ? this._sprites.get('equipment_worn:' + armorKey) : null;
        const helmetSprite = helmetKey ? this._sprites.get('equipment_worn:' + helmetKey) : null;
        const weaponSprite = weaponKey ? this._sprites.get('equipment_worn:' + weaponKey) : null;
        const toolSprite = toolKey ? this._sprites.get('equipment_worn:' + toolKey) : null;

        if (!armorSprite && !helmetSprite && !weaponSprite && !toolSprite && !clothesSprite) {
            this._compositeCache.set(cacheKey, base);
            return base;
        }

        const cw = base.width || base.naturalWidth || 16;
        const ch = base.height || base.naturalHeight || 16;
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(base, 0, 0, cw, ch);
        if (clothesSprite) {
            const offX = Math.floor(cw * (EQUIPMENT_OVERLAY_OFFSETS.clothes.offsetX || 0));
            const offY = Math.floor(ch * (EQUIPMENT_OVERLAY_OFFSETS.clothes.offsetY || 0));
            ctx.drawImage(clothesSprite, offX, offY, cw, ch);
        }
        if (armorSprite) {
            const offX = Math.floor(cw * (EQUIPMENT_OVERLAY_OFFSETS.armor.offsetX || 0));
            const offY = Math.floor(ch * (EQUIPMENT_OVERLAY_OFFSETS.armor.offsetY || 0));
            ctx.drawImage(armorSprite, offX, offY, cw, ch);
        }
        if (helmetSprite) {
            const offX = Math.floor(cw * (EQUIPMENT_OVERLAY_OFFSETS.helmet.offsetX || 0));
            const offY = Math.floor(ch * (EQUIPMENT_OVERLAY_OFFSETS.helmet.offsetY || 0));
            ctx.drawImage(helmetSprite, offX, offY, cw, ch);
        }
        if (weaponSprite) {
            const offX = Math.floor(cw * (EQUIPMENT_OVERLAY_OFFSETS.weapon.offsetX || 0));
            const offY = Math.floor(ch * (EQUIPMENT_OVERLAY_OFFSETS.weapon.offsetY || 0));
            ctx.drawImage(weaponSprite, offX, offY, cw, ch);
        }
        if (toolSprite) {
            const offX = Math.floor(cw * (EQUIPMENT_OVERLAY_OFFSETS.tool.offsetX || 0));
            const offY = Math.floor(ch * (EQUIPMENT_OVERLAY_OFFSETS.tool.offsetY || 0));
            ctx.drawImage(toolSprite, offX, offY, cw, ch);
        }

        const result = this._finishColonistOutline(canvas, drafted, nameColor, highlight);
        if (this._compositeCache.size > 200) this._compositeCache.clear();
        this._compositeCache.set(cacheKey, result);
        return result;
    }

    invalidateComposite(colonistId) {
        for (const key of this._compositeCache.keys()) {
            if (key.startsWith(colonistId + ':')) {
                this._compositeCache.delete(key);
            }
        }
    }

    // Returns true if the skin loaded and was swapped in. Returns false (and
    // leaves current sprites alone) on failure or if a newer switchSkin call
    // superseded this one (`token`).
    async _loadSkin(skinName, token) {
        // Load into a staging map so the current sprites remain visible until
        // the entire skin is ready, preventing a flash back to ASCII mid-load.
        const staging = new Map();
        const loaded = await this._tryLoadFromZip(skinName, staging) || await this._tryLoadFromFolder(skinName, staging);
        if (!loaded || token !== this._switchToken) return false;

        // Atomic swap: old sprites stay live until the new set is fully decoded.
        this._sprites = staging;
        this._compositeCache.clear();

        let bH = 0; while (this._sprites.has('entities:colonist_human_body_' + (bH + 1))) bH++;
        let bN = 0; while (this._sprites.has('entities:colonist_nymph_body_' + (bN + 1))) bN++;
        let bF = 0; while (this._sprites.has('entities:colonist_ferin_body_' + (bF + 1))) bF++;
        let bK = 0; while (this._sprites.has('entities:colonist_kobalos_body_' + (bK + 1))) bK++;
        let bB = 0; while (this._sprites.has('entities:colonist_bufos_body_' + (bB + 1))) bB++;
        let h = 0; while (this._sprites.has('entities:colonist_hair_' + (h + 1))) h++;
        let s = 0; while (this._sprites.has('entities:colonist_shirt_' + (s + 1))) s++;
        this._humanBodyCount = bH;
        this._nymphBodyCount = bN;
        this._ferinBodyCount = bF;
        this._kobalosBodyCount = bK;
        this._bufosBodyCount = bB;
        this._hairCount = h;
        this._shirtCount = s;
        return true;
    }

    async _tryLoadFromZip(skinName, target) {
        if (typeof JSZip === 'undefined') return false;
        try {
            const resp = await fetch(`skins/${skinName}.skin.zip`);
            if (!resp.ok) return false;
            const buf = await resp.arrayBuffer();
            const zip = await JSZip.loadAsync(buf);

            const manifestFile = zip.file('manifest.json');
            if (!manifestFile) return false;
            const manifest = JSON.parse(await manifestFile.async('string'));

            const loadPromises = [];
            for (const [category, keys] of Object.entries(manifest.sprites || {})) {
                for (const key of keys) {
                    const file = zip.file(`${category}/${key}.png`);
                    if (!file) continue;
                    loadPromises.push(
                        file.async('blob').then(blob => {
                            const url = URL.createObjectURL(blob);
                            return this._loadImage(url).then(img => {
                                URL.revokeObjectURL(url);
                                if (img) target.set(category + ':' + key, img);
                            });
                        })
                    );
                }
            }
            await Promise.all(loadPromises);
            return true;
        } catch (e) {
            return false;
        }
    }

    async _tryLoadFromFolder(skinName, target) {
        const basePath = `skins/${skinName}`;
        let manifest;
        try {
            const resp = await fetch(`${basePath}/manifest.json`);
            if (!resp.ok) return false;
            manifest = await resp.json();
        } catch (e) {
            return false;
        }

        const loadPromises = [];
        for (const [category, keys] of Object.entries(manifest.sprites || {})) {
            for (const key of keys) {
                const path = `${basePath}/${category}/${key}.png`;
                loadPromises.push(this._loadImage(path).then(img => {
                    if (img) target.set(category + ':' + key, img);
                }));
            }
        }
        await Promise.all(loadPromises);
        return true;
    }

    _loadImage(src) {
        return new Promise(resolve => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = src;
        });
    }
}
