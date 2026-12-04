const KEY = "ngo2003-market-v1";

export const TAGS = ["Handmade", "Gift", "Bakery", "Produce", "Upcycled", "Christmas", "Daily", "Vegetarian"];

function plusDays(days, hour = 18) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

export function seed() {
  return {
    shops: [
      {
        id: "mei",
        name: "Mei's Upcycle Studio",
        intro: "Retired maker. Turns leftover fabric and jars into gifts.",
        story: "I am Mei, 68. I remake discarded fabric and jars so nothing useful is wasted. Large text mode helps me read the shop tools — use it if you need it too.",
        image: "https://images.unsplash.com/photo-1452860606245-08befc0ff44b?auto=format&fit=crop&w=1200&q=70",
        ownerEmail: "mei@2003.demo",
        pickup: "Sham Shui Po community hall, Saturday 10:00–14:00",
        active: true,
      },
      {
        id: "farm",
        name: "Green Basket Farm",
        intro: "Family farm stall. Seasonal fruit and vegetables.",
        story: "We grow what the season allows and sell the same day we pick. Ask us if you need a smaller bunch.",
        image: "https://images.unsplash.com/photo-1488459716781-31db52582fe9?auto=format&fit=crop&w=1200&q=70",
        ownerEmail: "farm@2003.demo",
        pickup: "Market stall B12, weekday mornings",
        active: true,
      },
      {
        id: "bake",
        name: "Sunrise Bakery Corner",
        intro: "Fresh bread and cakes with a same-day sell window.",
        story: "Uncle Chan bakes before dawn. Bread and cake stay listed only until the time we set, then they leave the shelf.",
        image: "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=1200&q=70",
        ownerEmail: "bake@2003.demo",
        pickup: "Shop 3, Maple Street, until 6pm",
        active: true,
      },
      {
        id: "mug",
        name: "Happy Mug Workshop",
        intro: "Handmade cups and small festive gifts.",
        story: "A weekend workshop for neighbours who like clay. Each mug is slightly different.",
        image: "https://images.unsplash.com/photo-1514228742587-6b1558fcc036?auto=format&fit=crop&w=1200&q=70",
        ownerEmail: "mug@2003.demo",
        pickup: "Workshop door, Sunday 13:00–17:00",
        active: true,
      },
    ],
    products: [
      { id: "mei-tote", shopId: "mei", name: "Patchwork tote", price: 8000, stock: 6, tags: ["Handmade", "Gift", "Upcycled"], promo: false, sellBy: null, image: "https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=900&q=70", description: "Sturdy tote sewn from leftover fabric. Wide handles, easy to grip." },
      { id: "mei-candle", shopId: "mei", name: "Jar candle set", price: 6500, stock: 8, tags: ["Upcycled", "Gift", "Daily"], promo: true, sellBy: null, image: "https://images.unsplash.com/photo-1603006905003-be475563bc59?auto=format&fit=crop&w=900&q=70", description: "Soy candles in cleaned jars. In-shop promotion this week." },
      { id: "mei-tree", shopId: "mei", name: "Christmas cloth ornament", price: 4500, stock: 12, tags: ["Handmade", "Gift", "Christmas"], promo: false, sellBy: null, image: "https://images.unsplash.com/photo-1512909006721-3d6018887383?auto=format&fit=crop&w=900&q=70", description: "Small hanging ornament from scrap cloth. Indoor use." },
      { id: "farm-orange", shopId: "farm", name: "Seasonal oranges", price: 2800, stock: 20, tags: ["Produce", "Daily", "Vegetarian"], promo: false, sellBy: plusDays(3, 20), image: "https://images.unsplash.com/photo-1547514701-42782101795e?auto=format&fit=crop&w=900&q=70", description: "Picked this week. Best within the sell-by time on the listing." },
      { id: "farm-greens", shopId: "farm", name: "Leafy greens bunch", price: 1800, stock: 15, tags: ["Produce", "Daily", "Vegetarian"], promo: true, sellBy: plusDays(1, 18), image: "https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=900&q=70", description: "One bunch. Keep cool and use soon." },
      { id: "bake-loaf", shopId: "bake", name: "Country loaf", price: 3600, stock: 7, tags: ["Bakery", "Daily", "Vegetarian"], promo: false, sellBy: plusDays(1, 18), image: "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=900&q=70", description: "Same-day bread. Listing closes at the sell-by time." },
      { id: "bake-cake", shopId: "bake", name: "Orange loaf cake", price: 4800, stock: 4, tags: ["Bakery", "Gift", "Vegetarian"], promo: false, sellBy: plusDays(1, 16), image: "https://images.unsplash.com/photo-1464349095431-e9a21285b5f3?auto=format&fit=crop&w=900&q=70", description: "Butter cake with orange. Limited selling window." },
      { id: "mug-day", shopId: "mug", name: "Everyday clay mug", price: 8800, stock: 5, tags: ["Handmade", "Daily"], promo: false, sellBy: null, image: "https://images.unsplash.com/photo-1514228742587-6b1558fcc036?auto=format&fit=crop&w=900&q=70", description: "350 ml. Each glaze pool is a little different." },
      { id: "mug-xmas", shopId: "mug", name: "Festive gift mug", price: 9800, stock: 3, tags: ["Handmade", "Gift", "Christmas"], promo: true, sellBy: null, image: "https://images.unsplash.com/photo-1577937927133-66ef06acdf18?auto=format&fit=crop&w=900&q=70", description: "Wrapped simply, ready to give." },
    ],
    comments: [
      { id: "c1", productId: "mei-tote", author: "Helen M.", rating: 5, text: "Strong handles and you can see it was sewn by hand.", at: "2026-10-18" },
      { id: "c2", productId: "mei-tote", author: "David R.", rating: 4, text: "Bought one as a gift. The size is right for market day.", at: "2026-10-12" },
    ],
    orders: [
      {
        id: "NGO-1042",
        shopId: "mei",
        email: "guest.buyer@example.com",
        name: "Olivia Martin",
        phone: "+852 9000 0000",
        fulfillment: "pickup",
        address: "",
        items: [{ productId: "mei-tote", name: "Patchwork tote", qty: 1, price: 8000 }],
        total: 8000,
        status: "receipt_uploaded",
        receiptName: "transfer-note.png",
        receiptData: "",
        createdAt: new Date().toISOString(),
        note: "Demo order waiting for Mei to confirm the PayMe record.",
      },
    ],
    reports: [],
    promos: [
      { id: "promo-xmas", title: "Neighbourhood Christmas gifts", body: "Platform highlight chosen by 2003 NGO. No fee for the shops.", by: "ngo" },
    ],
    notices: [],
    users: [
      { email: "mei@2003.demo", name: "Mei Cheung", role: "seller", shopId: "mei", password: "demo123" },
      { email: "farm@2003.demo", name: "Green Basket", role: "seller", shopId: "farm", password: "demo123" },
      { email: "bake@2003.demo", name: "Uncle Chan", role: "seller", shopId: "bake", password: "demo123" },
      { email: "mug@2003.demo", name: "Happy Mug", role: "seller", shopId: "mug", password: "demo123" },
      { email: "admin@2003.demo", name: "2003 NGO Admin", role: "admin", shopId: null, password: "demo123" },
      { email: "alex@2003.demo", name: "Alex Chan", role: "customer", shopId: null, password: "demo123" },
    ],
    session: null,
    cart: [],
    prefs: { font: "md", contrast: false, view: "mobile" },
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return seed();
    const data = JSON.parse(raw);
    if (!data.shops || !data.products) return seed();
    return data;
  } catch {
    return seed();
  }
}

export function save(db) {
  const copy = { ...db };
  localStorage.setItem(KEY, JSON.stringify(copy));
}

export function reset() {
  localStorage.removeItem(KEY);
}
