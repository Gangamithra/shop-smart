// server.js
const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

// ---- Paths
const DATA = path.join(__dirname, "data");
const PUB = path.join(__dirname, "public");
const PRODUCTS_FILE = path.join(DATA, "products.json");
const USERS_FILE = path.join(DATA, "users.json");

// ---- Helpers
function readJSON(p, fallback) {
  try {
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, "utf8") || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2));
}
function serve(res, file, contentType) {
  const fp = path.join(PUB, file);
  fs.readFile(fp, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/html" });
      return res.end("<h1>404 Not Found</h1>");
    }
    res.writeHead(200, { "Content-Type": contentType });
    return res.end(content);
  });
}
function parseCookies(cookieHeader = "") {
  return cookieHeader.split(";").reduce((acc, part) => {
    const [k, v] = part.trim().split("=");
    if (k && v) acc[k] = decodeURIComponent(v);
    return acc;
  }, {});
}
function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json" });
  return res.end(JSON.stringify(obj));
}
function bodyParser(req) {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(b || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}
function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// ---- In-memory session & carts (session-scoped)
const sessions = new Map();           // sid -> {email, role, name}
const carts = new Map();              // sid -> [ {id,name,price,image,category} ]

// ---- Bootstrap data
if (!fs.existsSync(DATA)) fs.mkdirSync(DATA);
if (!fs.existsSync(USERS_FILE)) {
  writeJSON(USERS_FILE, [
    { id: 1, name: "Admin", email: "admin@shop.com", password: "admin123", role: "admin" },
    { id: 2, name: "User",  email: "user@shop.com",  password: "user123",  role: "user"  },
  ]);
}
if (!fs.existsSync(PRODUCTS_FILE)) {
  writeJSON(PRODUCTS_FILE, {
    electronics: [
      { id: 101, name: "Smartphone", price: 15000, image: "https://via.placeholder.com/300x200?text=Smartphone" },
      { id: 102, name: "Laptop",     price: 55000, image: "https://via.placeholder.com/300x200?text=Laptop"     },
      { id: 103, name: "Headphones", price: 2000,  image: "https://via.placeholder.com/300x200?text=Headphones" },
      { id: 104, name: "Smartwatch", price: 5000,  image: "https://via.placeholder.com/300x200?text=Smartwatch" },
      { id: 105, name: "BT Speaker", price: 3000,  image: "https://via.placeholder.com/300x200?text=Speaker"    }
    ],
    beauty: [
      { id: 201, name: "Face Cream", price: 500,  image: "https://via.placeholder.com/300x200?text=Face+Cream" },
      { id: 202, name: "Lipstick",   price: 350,  image: "https://via.placeholder.com/300x200?text=Lipstick"   },
      { id: 203, name: "Perfume",    price: 1200, image: "https://via.placeholder.com/300x200?text=Perfume"    },
      { id: 204, name: "Hair Oil",   price: 250,  image: "https://via.placeholder.com/300x200?text=Hair+Oil"   },
      { id: 205, name: "Body Lotion",price: 700,  image: "https://via.placeholder.com/300x200?text=Body+Lotion"}
    ],
    home: [
      { id: 301, name: "Vacuum",     price: 7000, image: "https://via.placeholder.com/300x200?text=Vacuum" },
      { id: 302, name: "Mixer",      price: 3500, image: "https://via.placeholder.com/300x200?text=Mixer"  },
      { id: 303, name: "Air Fryer",  price: 9000, image: "https://via.placeholder.com/300x200?text=Air+Fryer" },
      { id: 304, name: "Microwave",  price: 12000,image: "https://via.placeholder.com/300x200?text=Microwave" },
      { id: 305, name: "Purifier",   price: 8000, image: "https://via.placeholder.com/300x200?text=Purifier"  }
    ]
  });
}

// ---- Server
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies.sid;
  const session = sid ? sessions.get(sid) : null;

  // ---------- Static
  if (pathname === "/") return serve(res, "login.html", "text/html");
  if (pathname.endsWith(".html")) return serve(res, pathname.slice(1), "text/html");
  if (pathname.endsWith(".css"))  return serve(res, pathname.slice(1), "text/css");
  if (pathname.endsWith(".js"))   return serve(res, pathname.slice(1), "application/javascript");

  // ---------- Auth helpers
  function requireLogin() {
    if (!session) {
      return json(res, 401, { error: "Not logged in" });
    }
  }
  function requireAdmin() {
    if (!session || session.role !== "admin") {
      return json(res, 403, { error: "Admin only" });
    }
  }

  // ---------- API
  // Sign up
  if (pathname === "/api/signup" && req.method === "POST") {
    const { name, email, password, role } = await bodyParser(req);
    const users = readJSON(USERS_FILE, []);
    if (!name || !email || !password || !role) return json(res, 400, { error: "Missing fields" });
    if (users.find(u => u.email === email)) return json(res, 400, { error: "Email already exists" });
    users.push({ id: Date.now(), name, email, password, role });
    writeJSON(USERS_FILE, users);
    return json(res, 200, { message: "Signup success" });
  }

  // Login
  if (pathname === "/api/login" && req.method === "POST") {
    const { email, password } = await bodyParser(req);
    const users = readJSON(USERS_FILE, []);
    const user = users.find(u => u.email === email && u.password === password);
    if (!user) return json(res, 401, { error: "Invalid credentials" });
    const newsid = uid();
    sessions.set(newsid, { email: user.email, role: user.role, name: user.name });
    res.writeHead(200, {
      "Set-Cookie": `sid=${encodeURIComponent(newsid)}; HttpOnly; Path=/`,
      "Content-Type": "application/json"
    });
    return res.end(JSON.stringify({ message: "Login success", role: user.role, name: user.name }));
  }

  // Logout
  if (pathname === "/api/logout") {
    if (sid) sessions.delete(sid);
    res.writeHead(200, {
      "Set-Cookie": "sid=; Max-Age=0; Path=/",
      "Content-Type": "application/json"
    });
    return res.end(JSON.stringify({ message: "Logged out" }));
  }

  // Me
  if (pathname === "/api/me") {
    return json(res, 200, { session: session || null });
  }

  // Categories list
  if (pathname === "/api/categories") {
    const products = readJSON(PRODUCTS_FILE, {});
    return json(res, 200, Object.keys(products));
  }

  // Products (optional ?category=)
  if (pathname === "/api/products") {
    const products = readJSON(PRODUCTS_FILE, {});
    const cat = urlObj.searchParams.get("category");
    if (cat) return json(res, 200, products[cat] || []);
    return json(res, 200, products);
  }

  // ----- Admin APIs
  if (pathname === "/api/add-category" && req.method === "POST") {
    const guard = requireAdmin(); if (guard) return;
    const { category } = await bodyParser(req);
    if (!category) return json(res, 400, { error: "Category required" });
    const products = readJSON(PRODUCTS_FILE, {});
    if (!products[category]) products[category] = [];
    writeJSON(PRODUCTS_FILE, products);
    return json(res, 200, { message: "Category added" });
  }

  if (pathname === "/api/delete-category" && req.method === "POST") {
    const guard = requireAdmin(); if (guard) return;
    const { category } = await bodyParser(req);
    const products = readJSON(PRODUCTS_FILE, {});
    delete products[category];
    writeJSON(PRODUCTS_FILE, products);
    return json(res, 200, { message: "Category deleted" });
  }

  if (pathname === "/api/add-product" && req.method === "POST") {
    const guard = requireAdmin(); if (guard) return;
    const { category, name, price, image } = await bodyParser(req);
    if (!category || !name || !price) return json(res, 400, { error: "Missing fields" });
    const products = readJSON(PRODUCTS_FILE, {});
    if (!products[category]) products[category] = [];
    products[category].push({ id: Date.now(), name, price: Number(price), image: image || "" });
    writeJSON(PRODUCTS_FILE, products);
    return json(res, 200, { message: "Product added" });
  }

  if (pathname === "/api/update-product" && req.method === "POST") {
    const guard = requireAdmin(); if (guard) return;
    const { category, id, name, price, image } = await bodyParser(req);
    const products = readJSON(PRODUCTS_FILE, {});
    const arr = products[category] || [];
    const idx = arr.findIndex(p => p.id == id);
    if (idx === -1) return json(res, 404, { error: "Product not found" });
    if (name !== undefined) arr[idx].name = name;
    if (price !== undefined) arr[idx].price = Number(price);
    if (image !== undefined) arr[idx].image = image;
    products[category] = arr;
    writeJSON(PRODUCTS_FILE, products);
    return json(res, 200, { message: "Product updated" });
  }

  if (pathname === "/api/delete-product" && req.method === "POST") {
    const guard = requireAdmin(); if (guard) return;
    const { category, id } = await bodyParser(req);
    const products = readJSON(PRODUCTS_FILE, {});
    products[category] = (products[category] || []).filter(p => p.id != id);
    writeJSON(PRODUCTS_FILE, products);
    return json(res, 200, { message: "Product deleted" });
  }

  // ----- User: Cart APIs (session cart)
  if (pathname === "/api/add-to-cart" && req.method === "POST") {
    const guard = requireLogin(); if (guard) return;
    const { category, id } = await bodyParser(req);
    const products = readJSON(PRODUCTS_FILE, {});
    const item = (products[category] || []).find(p => p.id == id);
    if (!item) return json(res, 404, { error: "Item not found" });
    const cart = carts.get(sid) || [];
    cart.push({ ...item, category });
    carts.set(sid, cart);
    return json(res, 200, { message: "Added to cart" });
  }

  if (pathname === "/api/cart") {
    const guard = requireLogin(); if (guard) return;
    const cart = carts.get(sid) || [];
    const total = cart.reduce((s, i) => s + Number(i.price || 0), 0);
    return json(res, 200, { cart, total });
  }

  if (pathname === "/api/clear-cart" && req.method === "POST") {
    const guard = requireLogin(); if (guard) return;
    carts.set(sid, []);
    return json(res, 200, { message: "Cart cleared" });
  }

  // Confirm order (from billing)
  if (pathname === "/api/confirm-order" && req.method === "POST") {
    const guard = requireLogin(); if (guard) return;
    const { name, address, email, card } = await bodyParser(req);
    const cart = carts.get(sid) || [];
    if (!cart.length) return json(res, 400, { error: "Cart is empty" });
    if (!name || !address || !email || !card) return json(res, 400, { error: "Missing fields" });

    // basic validations (gmail + 16 digits)
    if (!/^[^\s@]+@gmail\.com$/i.test(email)) return json(res, 400, { error: "Use a valid Gmail address" });
    if (!/^\d{16}$/.test(card)) return json(res, 400, { error: "Card must be 16 digits" });

    // save order (simple file append model, per user)
    const ORDERS_FILE = path.join(DATA, `${session.email.replace(/[^a-z0-9@.]/gi,'_')}_orders.json`);
    const prev = readJSON(ORDERS_FILE, []);
    const total = cart.reduce((s, i) => s + Number(i.price || 0), 0);
    prev.push({
      id: Date.now(),
      when: new Date().toISOString(),
      items: cart,
      total,
      shipTo: { name, address, email }
    });
    writeJSON(ORDERS_FILE, prev);
    carts.set(sid, []);
    return json(res, 200, { message: "Order confirmed", total });
  }

  if (pathname === "/api/orders") {
    const guard = requireLogin(); if (guard) return;
    const ORDERS_FILE = path.join(DATA, `${session.email.replace(/[^a-z0-9@.]/gi,'_')}_orders.json`);
    const orders = readJSON(ORDERS_FILE, []);
    return json(res, 200, orders);
  }

  // Fallback
  res.writeHead(404, { "Content-Type": "text/html" });
  return res.end("<h1>404 Not Found</h1>");
});

server.listen(3000, () => {
  console.log("✅ Server running at http://localhost:3000");
});
