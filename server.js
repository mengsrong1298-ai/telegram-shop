// Run: npm install && BOT_TOKEN=... OWNER_ID=... node server.js
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const BOT_TOKEN = process.env.BOT_TOKEN;
const OWNER_ID = String(process.env.OWNER_ID || "");
const PAY_INFO = process.env.PAY_INFO || "Contact the shop for payment details";
const DB = "data.json";
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : { products: [], orders: [] };
const save = () => fs.writeFileSync(DB, JSON.stringify(db, null, 2));

const app = express();
app.use(express.json());
app.use(express.static("public"));

// Verify the request really comes from Telegram (anti-fake)
function auth(req, res, next) {
  try {
    const initData = (req.headers.authorization || "").replace("tma ", "");
    const p = new URLSearchParams(initData);
    const hash = p.get("hash");
    p.delete("hash");
    const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const check = crypto.createHmac("sha256", secret).update(str).digest("hex");
    if (check !== hash) return res.status(401).json({ error: "bad auth" });
    req.user = JSON.parse(p.get("user"));
    req.isOwner = String(req.user.id) === OWNER_ID;
    next();
  } catch { res.status(401).json({ error: "bad auth" }); }
}
const ownerOnly = (req, res, next) => req.isOwner ? next() : res.status(403).json({ error: "owner only" });

async function notify(chatId, text) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
  }).catch(console.error);
}
const esc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

app.get("/api/me", auth, (req, res) => res.json({ isOwner: req.isOwner, payInfo: PAY_INFO }));
app.get("/api/products", auth, (req, res) => res.json(db.products));

app.post("/api/products", auth, ownerOnly, (req, res) => {
  const { name, price, image, description } = req.body;
  if (!name || !(price > 0)) return res.status(400).json({ error: "name and price required" });
  const item = { id: Date.now().toString(36), name: String(name).slice(0, 80), price: Number(price),
    image: String(image || "").slice(0, 500), description: String(description || "").slice(0, 300) };
  db.products.push(item); save(); res.json(item);
});
app.delete("/api/products/:id", auth, ownerOnly, (req, res) => {
  db.products = db.products.filter(p => p.id !== req.params.id); save(); res.json({ ok: true });
});

app.post("/api/orders", auth, async (req, res) => {
  const { items, phone, address, payment } = req.body; // items: [{id, qty}]
  const lines = []; let total = 0;
  for (const it of items || []) {
    const p = db.products.find(x => x.id === it.id); const qty = Math.min(99, Math.max(1, +it.qty || 1));
    if (p) { lines.push({ name: p.name, price: p.price, qty }); total += p.price * qty; } // price taken from server, not client
  }
  if (!lines.length || !phone || !address) return res.status(400).json({ error: "incomplete order" });
  const order = { id: db.orders.length + 1, user: req.user, lines, total, phone, address, payment, status: "new", at: new Date().toISOString() };
  db.orders.push(order); save();
  const u = req.user;
  await notify(OWNER_ID, `🛒 <b>New order #${order.id}</b>\n` +
    lines.map(l => `• ${esc(l.name)} x${l.qty} — $${(l.price * l.qty).toFixed(2)}`).join("\n") +
    `\n\n<b>Total: $${total.toFixed(2)}</b>\nPayment: ${esc(payment)}\nPhone: ${esc(phone)}\nAddress: ${esc(address)}\n` +
    `Customer: ${esc(u.first_name || "")} ${u.username ? "@" + esc(u.username) : ""}`);
  await notify(u.id, `✅ Order #${order.id} received! Total: $${total.toFixed(2)}.\n` +
    (payment === "Bank transfer" ? `Please pay to: ${esc(PAY_INFO)}\nThen send the screenshot to the shop.` : "Pay on delivery."));
  res.json({ ok: true, id: order.id, total });
});

app.listen(process.env.PORT || 3000, () => console.log("Shop running"));
