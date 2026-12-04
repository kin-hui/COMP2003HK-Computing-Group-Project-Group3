import { TAGS } from "./data.js";

const pages = [
  ["shops", "Shop list"],
  ["categories", "Categories"],
  ["promos", "Promotions"],
  ["shop", "Shop page"],
  ["product", "Product"],
  ["cart", "Cart"],
  ["checkout", "Checkout"],
  ["pay", "Pay & receipt"],
  ["account", "Account"],
  ["seller", "Seller workspace"],
  ["ngo", "NGO workspace"],
];

const state = {
  page: "shops",
  view: "mobile",
  font: "md",
  contrast: false,
  look: "paper",
  query: "",
  kind: "All",
};

const LOOKS = [
  ["paper", "Paper"],
  ["studio", "Studio"],
  ["mosaic", "Mosaic"],
  ["poster", "Poster"],
];

const SHOP_LIST = [
  ["Mei's Upcycle Studio", "Retired maker. Turns leftover fabric and jars into gifts.", "https://images.unsplash.com/photo-1452860606245-08befc0ff44b?auto=format&fit=crop&w=1200&q=70", "Sham Shui Po", "Handmade"],
  ["Green Basket Farm", "Family farm stall. Seasonal fruit and vegetables.", "https://images.unsplash.com/photo-1488459716781-31db52582fe9?auto=format&fit=crop&w=1200&q=70", "Yuen Long", "Farm"],
  ["Sunrise Bakery Corner", "Fresh bread and cakes with a same-day sell window.", "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=1200&q=70", "Tai Po", "Bakery"],
  ["Happy Mug Workshop", "Handmade cups and small festive gifts.", "./images/mug.svg", "Sham Shui Po", "Gifts"],
];

const app = document.getElementById("app");

function kindClass(label) {
  const key = String(label).toLowerCase();
  if (key.includes("handmade") || key.includes("upcycl")) return "tone-clay";
  if (key.includes("farm") || key.includes("produce") || key.includes("vegetarian")) return "tone-farm";
  if (key.includes("bakery")) return "tone-sun";
  if (key.includes("gift") || key.includes("christmas")) return "tone-rose";
  if (key.includes("daily")) return "tone-lagoon";
  return "";
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

const pageSelect = document.getElementById("page-jump");
pages.forEach(([id, label]) => {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = label;
  pageSelect.append(option);
});
const assistantOption = document.createElement("option");
assistantOption.value = "assistant";
assistantOption.textContent = "Assistant";
pageSelect.append(assistantOption);

function applyChrome() {
  document.body.dataset.view = state.view;
  document.body.dataset.font = state.font;
  document.body.dataset.contrast = state.contrast ? "on" : "off";
  document.documentElement.classList.toggle("contrast", state.contrast);
  document.querySelectorAll("[data-look]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.look === state.look));
  });
  const live = document.getElementById("live");
  const lookName = LOOKS.find(([id]) => id === state.look)?.[1] || "Paper";
  if (live) live.textContent = state.page === "shops" ? `Shop list style: ${lookName}` : "";
  document.getElementById("view-mobile").setAttribute("aria-pressed", String(state.view === "mobile"));
  document.getElementById("view-desktop").setAttribute("aria-pressed", String(state.view === "desktop"));
  if (pageSelect.value !== state.page) pageSelect.value = state.page;
  const slug = state.page === "shops" ? "" : state.page;
  document.getElementById("fake-url").textContent = `2003.market/${slug}`;
}

function shell(title, body, current) {
  const buyer = [
    ["shops", "Shops", "tone-farm"],
    ["categories", "Categories", "tone-clay"],
    ["promos", "Promos", "tone-sun"],
    ["cart", "Cart", "tone-rose"],
    ["account", "Account", "tone-lagoon"],
  ];
  return `
    <header class="app-header">
      <div class="market-stripe" aria-hidden="true"></div>
      <p class="eyebrow">Layout review · sample content only</p>
      <div class="brand-row">
        <h1 class="brand">2003 Market</h1>
        <div class="a11y-tools">
          <div class="font-step" role="group" aria-label="Text size">
            <button type="button" data-font="sm" aria-label="Smaller text" aria-pressed="${state.font === "sm"}">−</button>
            <button type="button" data-font="md" aria-label="Default text size" aria-pressed="${state.font === "md"}">A</button>
            <button type="button" data-font="lg" aria-label="Larger text" aria-pressed="${state.font === "lg"}">+</button>
          </div>
          <button type="button" class="switch" data-action="contrast" role="switch" aria-checked="${state.contrast}" aria-label="High contrast">
            <span class="switch-label">${state.contrast ? "On" : "Off"}</span>
            <span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span>
          </button>
        </div>
      </div>
      <nav class="nav-row desktop-nav" aria-label="Primary">
        ${buyer.map(([id, label, tone]) => `<button type="button" class="nav-btn ${tone}" data-page="${id}" ${current === id ? 'aria-current="page"' : ""}>${esc(label)}</button>`).join("")}
      </nav>
      <p class="muted">${esc(title)}</p>
    </header>
    <main id="main" class="content">${body}
      <footer class="site-footer"><p>Pictures and prices are placeholders for layout review. Buttons on these screens do not place orders yet.</p></footer>
    </main>
    <nav class="bottom-nav" aria-label="Primary">
      ${buyer.map(([id, label, tone]) => `<button type="button" class="${tone}" data-page="${id}" ${current === id ? 'aria-current="page"' : ""}><span class="nav-dot" aria-hidden="true"></span>${esc(label)}</button>`).join("")}
    </nav>
    <button class="fab" type="button" data-page="assistant" aria-label="Open shopping assistant">AI</button>`;
}

function visibleShops() {
  const query = state.query.trim().toLowerCase();
  return SHOP_LIST.filter(([name, intro, , area, kind]) => {
    const kindOk = state.look === "paper" || state.kind === "All" || kind === state.kind;
    const hay = `${name} ${intro} ${area} ${kind}`.toLowerCase();
    return kindOk && (!query || hay.includes(query));
  });
}

function shopCards() {
  return visibleShops().map(([name, intro, img, area, kind]) => `
    <button class="shop-card ${kindClass(kind)}" type="button" data-page="shop">
      <span class="shop-media"><img src="${esc(img)}" alt="" /></span>
      <span class="shop-copy">
        <span class="shop-meta"><span class="kind ${kindClass(kind)}">${esc(kind)}</span><span class="shop-area">${esc(area)}</span></span>
        <strong class="shop-name">${esc(name)}</strong>
        <span class="shop-intro muted">${esc(intro)}</span>
      </span>
    </button>`).join("");
}

function pageShops() {
  const shops = visibleShops();
  const kinds = ["All", "Handmade", "Farm", "Bakery", "Gifts"];
  const empty = shops.length ? "" : `
    <div class="shops-empty">
      <p>No stalls match this search.</p>
      <button class="btn" type="button" data-shop-clear>Show all stalls</button>
    </div>`;
  return `
    <section class="section shops">
      <header class="shops-intro">
        <p class="shops-kicker">Neighbourhood stalls</p>
        <h2 class="shop-heading">Find a neighbourhood shop</h2>
        <p class="shops-lead muted">Small family stalls, homemade goods, and farm produce.</p>
      </header>
      <div class="shops-tools">
        <label>Search shops or products
          <input class="search" type="search" value="${esc(state.query)}" placeholder="Try tote, bread, orange" />
        </label>
        <div class="shops-filters" role="group" aria-label="Stall type">
          ${kinds.map((kind) => `<button type="button" class="chip ${kindClass(kind)}" data-shop-kind="${esc(kind)}" aria-pressed="${state.kind === kind}">${esc(kind)}</button>`).join("")}
        </div>
      </div>
      <div class="shop-list">${shopCards()}</div>
      ${empty}
    </section>`;
}

function pageCategories() {
  return `
    <section class="section">
      <h2>Categories</h2>
      <div class="chips">${["All", ...TAGS].map((tag, i) => `<button class="chip ${kindClass(tag)}" type="button" aria-pressed="${i === 0}">${esc(tag)}</button>`).join("")}</div>
      <div class="product-list">
        <article class="product-card stack"><img class="hero" style="height:140px" src="https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=800&q=70" alt="" /><strong>Patchwork tote</strong><span class="muted">Mei's Upcycle Studio</span><span class="price">HK$80.00</span></article>
        <article class="product-card stack"><img class="hero" style="height:140px" src="https://images.unsplash.com/photo-1547514701-42782101795e?auto=format&fit=crop&w=800&q=70" alt="" /><strong>Seasonal oranges</strong><span class="muted">Green Basket Farm</span><span class="price">HK$28.00</span></article>
      </div>
    </section>`;
}

function pagePromos() {
  return `
    <section class="section">
      <h2>Promotions</h2>
      <article class="panel stack tone-panel tone-rose"><p class="eyebrow">NGO platform</p><h3>Neighbourhood Christmas gifts</h3><p>A free highlight chosen by 2003 NGO. Shops are not charged.</p></article>
      <h3>In-shop offers</h3>
      <article class="product-card stack"><span class="badge tone-sun">Shop promotion</span><strong>Jar candle set</strong><p class="muted">Mei's Upcycle Studio · HK$65.00</p></article>
    </section>`;
}

function pageShop() {
  return `
    <section class="section">
      <img class="hero" src="https://images.unsplash.com/photo-1452860606245-08befc0ff44b?auto=format&fit=crop&w=1400&q=70" alt="" />
      <h2>Mei's Upcycle Studio</h2>
      <p>I am Mei, 68. I remake discarded fabric and jars so nothing useful is wasted. Large text helps me read the shop tools.</p>
      <p class="muted">Pickup: Sham Shui Po community hall, Saturday 10:00–14:00</p>
      <div class="row">
        <label>Sort<select><option>Name</option><option>Type</option><option>Price</option></select></label>
        <button class="chip" type="button">All items</button>
      </div>
      <div class="product-list">
        <button class="product-card stack" type="button" data-page="product"><strong>Patchwork tote</strong><span class="price">HK$80.00</span><span class="badge tone-farm">6 in stock</span></button>
        <article class="product-card stack"><strong>Jar candle set</strong><span class="price">HK$65.00</span><span class="badge tone-sun">Promotion</span></article>
        <article class="product-card stack"><strong>Christmas cloth ornament</strong><span class="price">HK$45.00</span><span class="badge tone-rose">Gift</span></article>
      </div>
    </section>`;
}

function pageProduct() {
  return `
    <section class="section product-layout">
      <img class="hero" src="https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=1200&q=70" alt="Patchwork tote" />
      <div class="stack">
        <p class="muted">Mei's Upcycle Studio</p>
        <h2>Patchwork tote</h2>
        <p class="price">HK$80.00 · 6 available</p>
        <p class="stars" aria-label="4.5 out of 5">★★★★☆ <span class="muted">2 reviews</span></p>
        <p>Sturdy tote sewn from leftover fabric. Wide handles, easy to grip.</p>
        <p><span class="badge tone-clay">Handmade</span> <span class="badge tone-rose">Gift</span> <span class="badge tone-lagoon">Upcycled</span></p>
        <button class="btn primary" type="button" data-page="cart">Add to cart</button>
        <h3>Reviews</h3>
        <article class="panel stack"><p>Strong handles and you can see it was sewn by hand.</p><p class="muted">Helen M. · 18 Oct 2026</p></article>
        <article class="panel stack"><label>Your comment<textarea placeholder="Sign-in customers can review later"></textarea></label></article>
      </div>
    </section>`;
}

function pageCart() {
  return `
    <section class="section">
      <h2>Cart</h2>
      <article class="panel row" style="justify-content:space-between">
        <div><strong>Patchwork tote</strong><p class="muted">Mei's Upcycle Studio</p><p class="price">HK$80.00</p></div>
        <div class="row"><button class="btn" type="button" aria-label="Decrease quantity">−</button><span class="price">1</span><button class="btn" type="button" aria-label="Increase quantity">+</button></div>
      </article>
      <p class="price">Total HK$80.00</p>
      <button class="btn primary" type="button" data-page="checkout">Checkout</button>
    </section>`;
}

function pageCheckout() {
  return `
    <section class="section stack">
      <h2>Checkout</h2>
      <p class="muted">Layout only. Nothing is submitted.</p>
      <fieldset class="stack"><legend>How should you receive this?</legend>
        <label><input type="radio" name="how" checked /> Self-pickup</label>
        <label><input type="radio" name="how" /> Seller delivery</label>
      </fieldset>
      <label>Email<input type="email" value="alex@2003.demo" /></label>
      <label>Your name<input type="text" value="Alex Chan" /></label>
      <div class="panel stack"><h3>Delivery fields</h3><p class="muted">Shown only when seller delivery is chosen.</p><label>Phone<input type="tel" placeholder="+852" /></label><label>Address<textarea>Flat, street, district</textarea></label></div>
      <div class="panel stack"><h3>This order</h3><p>Patchwork tote × 1</p><p class="price">HK$80.00</p></div>
      <button class="btn primary" type="button" data-page="pay">Continue to payment reference</button>
    </section>`;
}

function pagePay() {
  return `
    <section class="section stack">
      <h2>Pay NGO-1048</h2>
      <p>Mei's Upcycle Studio · HK$80.00 · Self-pickup</p>
      <div class="panel stack" style="min-height:180px;justify-items:center;align-content:center">
        <strong>DEMO QR</strong><span>PayMe / FPS / AlipayHK</span><span class="price">NGO-1048</span>
      </div>
      <p>Transfer the total and put <strong>NGO-1048</strong> in the payment note. The seller confirms it from their own record.</p>
      <label>Upload transfer receipt<input type="file" /></label>
      <button class="btn primary" type="button">Submit receipt</button>
      <p class="muted">Status on this layout: waiting for receipt.</p>
    </section>`;
}

function pageAccount() {
  return `
    <section class="section stack">
      <h2>Account</h2>
      <article class="panel stack"><h3>Guest</h3><p>Can buy with an email and look up an order reference.</p><label>Order reference<input value="NGO-1042" /></label></article>
      <article class="panel stack"><h3>Signed-in customer</h3><p>Alex Chan · past orders listed here</p><p class="badge">Delete account</p></article>
      <div class="stack">
        <button class="btn" type="button" data-page="seller">Preview seller workspace</button>
        <button class="btn" type="button" data-page="ngo">Preview NGO workspace</button>
      </div>
    </section>`;
}

function pageSeller() {
  return `
    <section class="section stack">
      <p class="eyebrow">Mei · shop workspace</p>
      <h2>Orders and stock</h2>
      <div class="stat-row">
        <article class="panel"><strong>1</strong><p>Receipt to check</p></article>
        <article class="panel"><strong>HK$80.00</strong><p>Waiting</p></article>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Order</th><th>Buyer</th><th>Total</th><th>Next</th></tr></thead>
        <tbody><tr><td>NGO-1042<br><span class="muted">Pickup</span></td><td>Olivia Martin</td><td class="price">HK$80.00</td><td><button class="btn" type="button">Confirm payment</button></td></tr></tbody>
      </table></div>
      <h3>Products</h3>
      <article class="panel row" style="justify-content:space-between"><div><strong>Patchwork tote</strong><p class="muted">HK$80.00 · stock 6</p></div><span class="badge">Promo off</span></article>
      <article class="panel stack"><h3>Add a product</h3><label>Name<input placeholder="New item" /></label><label>Price HKD<input type="number" value="40" /></label><label>Stock<input type="number" value="4" /></label><label>Sell-by time<input type="datetime-local" /></label><div class="check-grid">${TAGS.slice(0, 4).map((tag) => `<label><input type="checkbox" /> ${esc(tag)}</label>`).join("")}</div></article>
    </section>`;
}

function pageNgo() {
  return `
    <section class="section stack">
      <h2>2003 NGO</h2>
      <article class="panel row" style="justify-content:space-between"><div><strong>Mei's Upcycle Studio</strong><p class="muted">Listed</p></div><button class="btn" type="button">Remove</button></article>
      <article class="panel stack"><h3>Add a shop</h3><label>Shop name<input /></label><label>Owner email<input type="email" /></label><label>Story<textarea></textarea></label></article>
      <article class="panel stack"><h3>Reports</h3><p>No open reports in this layout.</p></article>
    </section>`;
}

function pageAssistant() {
  return `
    <section class="section stack">
      <h2>Shopping assistant</h2>
      <div class="chips"><button class="chip" type="button" aria-pressed="true">Chat</button><button class="chip" type="button">Photo</button></div>
      <label>What do you need?<textarea>A handmade gift under HK$100</textarea></label>
      <article class="panel stack"><strong>Patchwork tote</strong><p class="muted">Matched from tags: Handmade, Gift</p><p class="price">HK$80.00</p></article>
      <p class="muted">Photo search will ask the seller tags you can see, then match the catalogue.</p>
      <button class="btn" type="button" data-page="shops">Back to shops</button>
    </section>`;
}

const views = { shops: pageShops, categories: pageCategories, promos: pagePromos, shop: pageShop, product: pageProduct, cart: pageCart, checkout: pageCheckout, pay: pagePay, account: pageAccount, seller: pageSeller, ngo: pageNgo, assistant: pageAssistant };

function render() {
  applyChrome();
  const draw = views[state.page] || pageShops;
  const title = pages.find(([id]) => id === state.page)?.[1] || "Assistant";
  app.dataset.look = state.page === "shops" ? state.look : "paper";
  app.innerHTML = shell(title, draw(), state.page);
  app.querySelector(".search")?.addEventListener("input", (event) => {
    state.query = event.target.value;
    const pos = event.target.selectionStart ?? event.target.value.length;
    render();
    const next = app.querySelector(".search");
    if (next) {
      next.focus();
      if (typeof next.setSelectionRange === "function") next.setSelectionRange(pos, pos);
    }
  });
  app.querySelectorAll("[data-shop-kind]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      state.kind = button.dataset.shopKind;
      render();
    });
  });
  app.querySelector("[data-shop-clear]")?.addEventListener("click", (event) => {
    event.stopPropagation();
    state.query = "";
    state.kind = "All";
    render();
  });
  app.querySelector("[data-action='contrast']")?.addEventListener("click", (event) => {
    event.stopPropagation();
    state.contrast = !state.contrast;
    render();
  });
}

document.body.addEventListener("click", (event) => {
  if (event.target.closest("select, option, .look-switch")) return;
  const font = event.target.closest("[data-font]");
  if (font) { state.font = font.dataset.font; render(); return; }
  const kind = event.target.closest("[data-shop-kind]");
  if (kind) { state.kind = kind.dataset.shopKind; render(); return; }
  if (event.target.closest("[data-shop-clear]")) { state.query = ""; state.kind = "All"; render(); return; }
  const page = event.target.closest("[data-page]");
  if (page) { state.page = page.dataset.page; render(); }
});

document.querySelector(".look-switch").addEventListener("click", (event) => {
  const button = event.target.closest("[data-look]");
  if (!button || button.dataset.look === state.look) return;
  state.look = button.dataset.look;
  if (state.look === "paper") state.kind = "All";
  state.page = "shops";
  render();
});

pageSelect.addEventListener("change", () => {
  if (pageSelect.value === state.page) return;
  state.page = pageSelect.value;
  render();
});

document.getElementById("view-mobile").addEventListener("click", () => { state.view = "mobile"; render(); });
document.getElementById("view-desktop").addEventListener("click", () => { state.view = "desktop"; render(); });

render();
