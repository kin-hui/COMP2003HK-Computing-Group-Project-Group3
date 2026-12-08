/**
 * P2 Module — Decoupled Theme Skins (17 Palettes) & 16 Vetted Frame Recipes
 *
 * Rules:
 * - Theme (`skin`) = visual mood & color palette only. Never resets layout or seller content.
 * - Frame (`frame`) = structural layout arrangement only. Works identically with all 17 themes.
 * - Seller Identity (`coverPhoto`, `title`, `story`) = preserved across every theme and frame switch.
 */

export const THEME_SKINS_META = Object.freeze([
  // Original 7 signature moods
  { id: "muji", label: "Muji Warm", swatch: "#f6f2eb", accent: "#8c6239", desc: "Blonde oak, plaster & warm craft" },
  { id: "nature", label: "Nature & Farm", swatch: "#eef4ee", accent: "#2d6a4f", desc: "Daylight greens, trail & harvest" },
  { id: "mono", label: "White, Grey & Black", swatch: "#f4f4f6", accent: "#18181b", desc: "Architectural cool monochrome" },
  { id: "holiday", label: "Holiday & Gift", swatch: "#f6f2ee", accent: "#8b2635", desc: "Evergreen pine & cranberry" },
  { id: "water", label: "Ocean & Water", swatch: "#eef5fa", accent: "#0c6e99", desc: "Coastal clarity & marine blues" },
  { id: "cartoon", label: "Cartoon Pop", swatch: "#fffbea", accent: "#d946ef", desc: "Playful indie-illustrator ink" },
  { id: "pet", label: "Pet Corner", swatch: "#fdf6ef", accent: "#b45309", desc: "Warm neighbourhood pet boutique" },
  // 10 additional curated color palettes
  { id: "sage", label: "Sage Botanical", swatch: "#f1f5f1", accent: "#4a6b53", desc: "Soft eucalyptus & botanical moss" },
  { id: "terracotta", label: "Terracotta Clay", swatch: "#faf3ee", accent: "#b55233", desc: "Baked earthenware & warm sienna" },
  { id: "cobalt", label: "Cobalt Gallery", swatch: "#f1f5fc", accent: "#1d4ed8", desc: "Crisp gallery blue & bright white" },
  { id: "lavender", label: "Soft Lavender", swatch: "#f6f3fa", accent: "#6d4c9f", desc: "Muted lilac tint & deep plum" },
  { id: "sand", label: "Desert Sand", swatch: "#f7f3ea", accent: "#7c5c3e", desc: "Sunlit limestone & espresso ink" },
  { id: "rose", label: "Blush Rose", swatch: "#fcf2f4", accent: "#9f3b54", desc: "Dusty rose paper & berry accent" },
  { id: "slate", label: "Nordic Slate", swatch: "#f2f5f8", accent: "#334155", desc: "Cool steel grey & crisp slate" },
  { id: "matcha", label: "Kyoto Matcha", swatch: "#f3f6ef", accent: "#3f6212", desc: "Ceremonial matcha & rice paper" },
  { id: "amber", label: "Honey Amber", swatch: "#fdf8ec", accent: "#a16207", desc: "Golden ochre & warm cocoa" },
  { id: "midnight", label: "Midnight Ink", swatch: "#141821", accent: "#38bdf8", desc: "Deep charcoal-navy dark studio" },
]);

export const VALID_SKINS = new Set(THEME_SKINS_META.map((s) => s.id));

export const FRAME_RECIPES = Object.freeze([
  // Original 6 core frames
  { id: "split-left", label: "Photo beside my story", shortDesc: "Story left, cover photo right, 3-column product grid.", baseEngine: "split", legacyTheme: "bloom" },
  { id: "split-right", label: "Story beside my photo", shortDesc: "Cover photo left, story right, 2-column large cards.", baseEngine: "split", legacyTheme: "bloom" },
  { id: "editorial-banner", label: "Big cover photo", shortDesc: "Wide panoramic cover + story band below + 3-col row.", baseEngine: "editorial", legacyTheme: "field" },
  { id: "editorial-story", label: "Cover + story card", shortDesc: "Wide cover + framed 'About our shop' card + 2-col showcase.", baseEngine: "editorial", legacyTheme: "field" },
  { id: "rail-shelf", label: "Browse a shelf", shortDesc: "Centered story + cover above horizontal swipeable shelf.", baseEngine: "rail", legacyTheme: "field" },
  { id: "catalog-first", label: "Products first", shortDesc: "Compact intro bar with mini cover + instant product grid.", baseEngine: "catalog", legacyTheme: "bloom" },
  // 10 additional layout variations
  { id: "hero-centered", label: "Centered showcase", shortDesc: "Centered cover photo, centered shop story, and balanced 3-col grid.", baseEngine: "editorial", legacyTheme: "field" },
  { id: "asymmetric-bento", label: "Featured spotlight", shortDesc: "One oversized hero product beside stacked secondary items.", baseEngine: "split", legacyTheme: "bloom" },
  { id: "list-story", label: "Journal list", shortDesc: "Clean horizontal product rows with spacious text & pickup notes.", baseEngine: "catalog", legacyTheme: "bloom" },
  { id: "compact-rows", label: "Quick price menu", shortDesc: "Fast-scan neighbourhood menu rows ideal for bakery & produce.", baseEngine: "catalog", legacyTheme: "bloom" },
  { id: "gallery-masonry", label: "2-col lookbook", shortDesc: "Tall 4:5 portrait 2-column gallery with top story band.", baseEngine: "editorial", legacyTheme: "field" },
  { id: "story-sidebar", label: "Story sidebar", shortDesc: "Left 'About our shop' & pickup column beside a 2-col product grid.", baseEngine: "split", legacyTheme: "bloom" },
  { id: "poster-split", label: "Tall poster hero", shortDesc: "Tall portrait cover left with stacked story & quick-buy list right.", baseEngine: "split", legacyTheme: "field" },
  { id: "strip-minimal", label: "Clean minimal strip", shortDesc: "Airy minimal header with cover strip and 3-card showcase.", baseEngine: "editorial", legacyTheme: "field" },
  { id: "market-board", label: "Market board", shortDesc: "Top pickup ticker, bold category pills, and 2-column fresh cards.", baseEngine: "catalog", legacyTheme: "bloom" },
  { id: "duo-feature", label: "Dual highlight", shortDesc: "Two large featured hero cards side-by-side above the rest of shop.", baseEngine: "editorial", legacyTheme: "field" },
]);

export const VALID_FRAMES = new Set(FRAME_RECIPES.map((f) => f.id));

export function normalizeFrameId(frameOrVariant) {
  if (VALID_FRAMES.has(frameOrVariant)) return frameOrVariant;
  if (frameOrVariant === "rail") return "rail-shelf";
  if (frameOrVariant === "editorial") return "editorial-banner";
  if (frameOrVariant === "catalog" || frameOrVariant === "local") return "catalog-first";
  return "split-left";
}

export function pickSmartStartingFrame(skin, existingShops = [], rng = Math.random) {
  const counts = new Map(FRAME_RECIPES.map((f) => [f.id, 0]));
  for (const s of existingShops) {
    const shopSkin = s?.design?.skin || s?.skin;
    if (shopSkin !== skin) continue;
    const fId = normalizeFrameId(s?.design?.frame || s?.design?.variant);
    counts.set(fId, (counts.get(fId) || 0) + 1);
  }
  const minCount = Math.min(...counts.values());
  const candidates = FRAME_RECIPES.map((f) => f.id).filter((id) => counts.get(id) === minCount);
  const idx = Math.floor(rng() * candidates.length) % candidates.length;
  return candidates[idx];
}

export function nextShuffleFrame(currentFrame, seenFrames = [], rng = Math.random) {
  const current = normalizeFrameId(currentFrame);
  const seen = new Set(seenFrames.filter((id) => VALID_FRAMES.has(id)));
  seen.add(current);
  let remaining = FRAME_RECIPES.map((f) => f.id).filter((id) => !seen.has(id));
  let nextSeen = [...seen];
  if (remaining.length === 0) {
    remaining = FRAME_RECIPES.map((f) => f.id).filter((id) => id !== current);
    nextSeen = [current];
  }
  const idx = Math.floor(rng() * remaining.length) % remaining.length;
  const nextFrame = remaining[idx];
  nextSeen.push(nextFrame);
  return { frame: nextFrame, seenFrames: nextSeen };
}

export function applyThemeSkinOnly(shop, skin) {
  if (!VALID_SKINS.has(skin)) {
    throw Object.assign(new Error(`Invalid theme skin: ${skin}`), { code: 400 });
  }
  shop.skin = skin;
  shop.design.skin = skin;
  return shop;
}

export function applyFrameChoice(shop, frameId) {
  if (!VALID_FRAMES.has(frameId)) {
    throw Object.assign(new Error(`Invalid frame recipe: ${frameId}`), { code: 400 });
  }
  const current = normalizeFrameId(shop.design.frame || shop.design.variant);
  if (current !== frameId) {
    shop.design.prevFrame = current;
  }
  const recipe = FRAME_RECIPES.find((f) => f.id === frameId);
  shop.design.frame = frameId;
  shop.design.variant = frameId;
  shop.design.theme = recipe.legacyTheme;
  return shop;
}

export function undoFrameChoice(shop) {
  const prev = shop?.design?.prevFrame;
  if (!prev || !VALID_FRAMES.has(prev)) return false;
  const current = normalizeFrameId(shop.design.frame || shop.design.variant);
  const recipe = FRAME_RECIPES.find((f) => f.id === prev);
  shop.design.frame = prev;
  shop.design.variant = prev;
  shop.design.theme = recipe.legacyTheme;
  shop.design.prevFrame = current;
  return true;
}
