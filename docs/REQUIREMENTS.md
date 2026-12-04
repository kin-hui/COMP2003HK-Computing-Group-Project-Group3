# 2003 NGO — Neighborhood Marketplace Requirements

**Client:** 2003 NGO (course tutor as stakeholder)  
**Product:** Intelligent multi-seller retail web app with AI shopping copilot  
**Language:** English  
**Platform:** Responsive **web app** (mobile-first)  
**First demo:** Localhost with ~1–3 seeded shops  

---

## 1. Problem

50+ small neighborhood shops (family-run, homemade / farmer / upcycled goods) are offline, lack affordable marketing channels, and found HKTVmall fees too expensive. Many sellers are disadvantaged community members (弱勢社群), including elderly sellers with low vision. NGO wants a free, simple online channel to onboard them gradually and reach more customers.

---

## 2. Confirmed decisions (client Q&A)

| # | Topic | Decision |
|---|--------|----------|
| 1 | Platform | Web app |
| 2 | Language | English |
| 3 | Fulfillment | Customer chooses **Self-pickup** or **Seller delivery** (delivery requires contact + address) |
| 4 | Order statuses | Unpaid → Paid (receipt uploaded) → Seller confirmed → Ready / Out for delivery → Completed / Disputed |
| 5 | Payment verification | **Seller only** cross-checks PayMe / FPS / Alipay records |
| 6 | Fees | Fully free for sellers and NGO |
| 7 | Seller onboarding | NGO admin adds / removes shops |
| 8 | Moderation | Seller and customer can **report**; NGO admin handles |
| 9 | Stock | Seller maintains qty; time-sensitive items (bread/cake) require **limited sell window** on listing |
| 10 | Notifications | Email + web-app push |
| 11 | AI | Text chat **and** visual/photo search |
| 12 | Accessibility v1 | **Font size** + **high-contrast** toggles only |
| 13 | Promotions | In-shop promos = seller; whole-shop / platform promos = NGO admin |
| 14 | Privacy | Customers choose whether to save data; can **delete account** |
| 15 | Sem 1 demo | Shop list → shop → product → AI find → cart → QR pay → receipt upload |

---

## 3. User roles

### NGO Admin (app owner)
- Add / remove shops
- Edit high-level shop info
- Create platform / whole-shop promotions
- Receive and handle reports

### Shop Owner
- Maintain shop page (banner, story/intro)
- Products: photos, description, price, stock, tags (checkboxes), optional sell-by window
- In-shop promotions
- Reply to comments
- Confirm payment receipts against PayMe/FPS/Alipay
- View sales qty / earnings reports
- Report abuse

### Customer (Guest or Signed-in)
- Guest: browse, buy, pay, follow up via email
- Signed-in: purchase history in app; optional data save; account deletion
- Self-pickup or seller delivery
- Leave ratings/comments; report listings/users
- Accessibility: larger font + high contrast
- AI chatbot + photo search

---

## 4. Buyer information architecture

Bottom nav (mobile-first):

1. **Shop list** (default) — search shops  
2. **Categories** — browse by category / item  
3. **Promotion** — platform and featured promos  
4. **Cart**  
5. **Account** — profile, accessibility toggles, history  

**AI chat** floating control: bottom-right, above Account.

### Shop page
- Customizable banner / photo  
- Seller short intro / story  
- Product list with sort/filter: name, type, price, promotion  

### Product page
- Description, internal tags, stock / time window  
- Comments + ratings  
- Add to cart  

### Checkout (Phase 1 payment)
1. Choose pickup or delivery (delivery → contact + address)  
2. Show seller PayMe / FPS / Alipay QR  
3. Customer pays externally using **order reference** in transfer note  
4. Customer uploads receipt  
5. Seller confirms against their payment app records  

---

## 5. AI + tagging

- On product create/edit, seller selects tags via **checkboxes** (taxonomy).  
- AI chat uses tags + catalog text to recommend shops/items.  
- Visual search: customer uploads/snaps a photo to find similar catalog items.  

Suggested starter tag groups:
- Product type (Handmade, Gift, Bakery, Produce, Upcycled, …)
- Occasion (Daily, Christmas, Birthday, …)
- Dietary (Vegetarian, No nuts, …) where relevant
- Price band
- Accessibility / story tags (Elder-made, Community project, …)

---

## 6. Accessibility (v1)

Align with HK Elderly-friendly Design Guide + WCAG 2.2 AA basics where practical:

- Global **Large text** toggle  
- Global **High contrast** toggle  
- Large tap targets, simple layout, plain English  
- Works at 200% browser zoom  

Out of scope for v1: screen-reader deep polish beyond basic semantics, voice UI.

---

## 7. Sem 1 MVP scope

**In**
- 3 roles (basic auth)
- Shop list, shop page, categories, product detail, cart
- Font + contrast toggles
- 1–3 demo shops (first = low-vision-friendly seller)
- QR (PayMe/FPS/Alipay) + receipt upload + seller confirm
- Pickup / delivery choice
- Tag checkboxes + AI text chat (constrained) + basic visual search
- NGO add/remove shop; report inbox (basic)
- Stock qty + sell-by window for perishable items
- Localhost demo

**Later (Sem 2 / backlog)**
- Rich analytics dashboards
- Advanced promotion engine
- Full review summarization / product compare polish
- CSV import/export depth
- Deeper a11y beyond toggles

---

## 8. Payment approach (free + workable in HK)

See `docs/PAYMENT-APPROACH.md`.

---

## 9. Design artifacts

- Figma low-fi: https://www.figma.com/design/eoQkl3jzWg89G5xND8InZq  
- Local wireframe notes under `design/`
