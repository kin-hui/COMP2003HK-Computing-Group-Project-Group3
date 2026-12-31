/**
 * P1 Module — Phase-1 Prototype Auth, Demo Accounts & Per-Account Persistence
 *
 * Separates:
 * - 1 NGO Admin account (views & manages partner shop list; zero access to private seller orders/receipts)
 * - 2 isolated Shop Owner accounts (each sees & manages only their own shopId)
 *   - Owner 1: Established shop ("Clothy & Oak")
 *   - Owner 2: First-time shop owner (prompts for shop name -> live URL slug on first login)
 *
 * NOTE: Prototype uses client-side demo accounts + localStorage for offline/GitHub Pages demos.
 * Production backend replaces this with server-side salted Argon2/bcrypt auth + HttpOnly sessions.
 */

export const STORAGE_KEY = "neighbour_studio_state_v1";

export const DEMO_ACCOUNTS = Object.freeze([
  {
    id: "acc-admin",
    email: "admin@2003ngo.hk",
    role: "ngo",
    shopId: null,
    displayName: "2003 NGO Admin",
    badge: "Site Admin",
    summary: "Manage partner shop directory, provision/rename/remove shops (zero access to private seller orders).",
  },
  {
    id: "acc-owner1",
    email: "owner1@clothyoak.hk",
    role: "owner",
    shopId: "seller1",
    displayName: "May Lin (Owner 1)",
    badge: "Shop Owner · Established",
    summary: "Manages Clothy & Oak (/clothysell) — already published with sample catalog & orders.",
  },
  {
    id: "acc-owner2",
    email: "owner2@newmaker.hk",
    role: "owner",
    shopId: "seller2",
    displayName: "Ken Chan (Owner 2)",
    badge: "Shop Owner · First-Time Setup",
    summary: "First-time shop owner — prompts to name your shop & generate your live URL on first login.",
  },
  {
    id: "acc-customer1",
    email: "buyer@neighbour.hk",
    role: "customer",
    shopId: null,
    displayName: "Alex Wong (Customer)",
    badge: "Customer",
    summary: "Shopper account — browse published shops, track private orders, save optional contact info, or delete account.",
  },
]);

/** Additional presenter-only demo identities (e.g. Mud & Charm Craft owner for live NGO demo) */
export const PRESENTER_DEMO_ACCOUNTS = Object.freeze([
  {
    id: "acc-owner-mud",
    email: "owner-mud@mudandcharm.hk",
    role: "owner",
    shopId: "demo-craft",
    displayName: "Siu Ling (Mud & Charm)",
    badge: "Shop Owner · Mud & Charm Craft",
    summary: "Manages Mud & Charm Craft (/mudandcharm) — customize layout, theme, story, products & direct QR.",
  },
]);

export function findDemoAccount(emailOrId) {
  const needle = String(emailOrId || "").trim().toLowerCase();
  if (!needle) return null;
  const all = [...DEMO_ACCOUNTS, ...PRESENTER_DEMO_ACCOUNTS];
  return all.find(
    (a) => a.id.toLowerCase() === needle || a.email.toLowerCase() === needle,
  ) || null;
}

export function savePersistedStudio(payload) {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadPersistedStudio() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPersistedStudio() {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
