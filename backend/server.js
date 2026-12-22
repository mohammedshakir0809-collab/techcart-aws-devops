const express = require('express'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const app = express(), PORT = process.env.PORT || 5000, DATA_FILE = path.join(__dirname, 'data.json');
const sqs = new SQSClient({ region: process.env.AWS_REGION || 'ap-south-1' });
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));
const def = { users: [], orders: [], products: [
  { id: 1, name: 'CloudBook Pro Laptop', price: 74999, category: 'Laptops', stock: 12 },
  { id: 2, name: 'DevOps Mechanical Keyboard', price: 4999, category: 'Accessories', stock: 25 },
  { id: 3, name: 'Noise-Cancelling Headset', price: 8999, category: 'Audio', stock: 18 },
  { id: 4, name: '4K USB-C Monitor 27"', price: 28999, category: 'Monitors', stock: 9 },
  { id: 5, name: 'Ergonomic Wireless Mouse', price: 2499, category: 'Accessories', stock: 30 },
  { id: 6, name: 'NVMe External SSD 1TB', price: 7999, category: 'Storage', stock: 15 }
]};
const load = () => { if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify(def, null, 2)); return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); };
const save = d => fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2));
const hashPw = (p, s = crypto.randomBytes(16).toString('hex')) => `${s}:${crypto.scryptSync(p, s, 64).toString('hex')}`;
const checkPw = (p, st) => { const [s, k] = st.split(':'); return crypto.scryptSync(p, s, 64).toString('hex') === k; };
const sessions = new Map();
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'TechCart API', sqsConnected: !!process.env.SQS_QUEUE_URL }));
app.get('/api/products', (req, res) => res.json(load().products));
app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
  const d = load();
  if (d.users.find(u => u.email === email.toLowerCase())) return res.status(409).json({ error: 'Email already registered' });
  d.users.push({ id: d.users.length + 1, name, email: email.toLowerCase(), password: hashPw(password) });
  save(d); res.status(201).json({ message: 'Registered successfully' });
});
app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {}, d = load();
  const u = d.users.find(x => x.email === (email || '').toLowerCase());
  if (!u || !checkPw(password || '', u.password)) return res.status(401).json({ error: 'Invalid credentials' });
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { id: u.id, name: u.name, email: u.email });
  res.json({ token, user: { id: u.id, name: u.name, email: u.email } });
});
const auth = (req, res, next) => { const u = sessions.get((req.headers.authorization || '').replace('Bearer ', '')); if (!u) return res.status(401).json({ error: 'Please log in first' }); req.user = u; next(); };
app.post('/api/orders', auth, async (req, res) => {
  const { items } = req.body || {}; if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Cart is empty' });
  const d = load(); let total = 0;
  const orderItems = items.map(it => { const p = d.products.find(x => x.id === it.productId); if (!p) return null; const qty = Math.max(1, Number(it.qty) || 1); total += p.price * qty; return { productId: p.id, name: p.name, price: p.price, qty }; }).filter(Boolean);
  const order = { id: 'ORD-' + (1000 + d.orders.length + 1), userId: req.user.id, customer: req.user.name, email: req.user.email, items: orderItems, total, status: 'PLACED', createdAt: new Date().toISOString() };
  d.orders.push(order); save(d);
  if (process.env.SQS_QUEUE_URL) { try { await sqs.send(new SendMessageCommand({ QueueUrl: process.env.SQS_QUEUE_URL, MessageBody: `Order ${order.id} | Customer: ${order.customer} (${order.email}) | Total: Rs.${order.total}` })); } catch (e) { console.error('SQS:', e.message); } }
  res.status(201).json(order);
});
app.get('/api/orders', auth, (req, res) => res.json(load().orders.filter(o => o.userId === req.user.id).reverse()));
app.get('/api/admin/orders', (req, res) => res.json(load().orders.slice().reverse()));
app.listen(PORT, '127.0.0.1', () => console.log(`TechCart API on ${PORT}`));
