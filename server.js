
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "blago-data.json");

fs.mkdirSync(DATA_DIR, { recursive: true });

function initialData() {
  const categories = [
    { id: 1, name: "Кофе и напитки", sort_order: 1 }
  ];

  const rows = [
    ["Эспрессо", "36 мл", "36 мл", 200],
    ["Американо", "S", "200 мл", 220],
    ["Американо", "M", "300 мл", 260],
    ["Американо", "L", "400 мл", 300],
    ["Капучино", "S", "200 мл", 260],
    ["Капучино", "M", "300 мл", 300],
    ["Капучино", "L", "400 мл", 340],
    ["Латте", "M", "300 мл", 270],
    ["Латте", "L", "400 мл", 340],
    ["Флэт Уайт", "S", "200 мл", 300],
    ["Флэт Уайт", "L", "400 мл", 400],
    ["Раф", "M", "300 мл", 300],
    ["Раф", "L", "400 мл", 400],
    ["Какао", "S", "200 мл", 260],
    ["Какао", "M", "300 мл", 290],
    ["Какао", "L", "400 мл", 320],
    ["Горячий шоколад", "S", "200 мл", 280],
    ["Матча", "S", "200 мл", 250],
    ["Матча", "M", "300 мл", 290],
    ["Матча", "L", "400 мл", 320]
  ];

  const products = rows.map((r, i) => ({
    id: i + 1,
    name: r[0],
    category_id: 1,
    size: r[1],
    volume: r[2],
    price: r[3],
    active: 1
  }));

  const mods = [
    ["Дополнительный шот", "Дополнения", 70],
    ["Растительное молоко", "Молоко", 80],
    ["Безлактозное молоко", "Молоко", 60],
    ["Ванильный сироп", "Сиропы", 40],
    ["Карамельный сироп", "Сиропы", 40],
    ["Сахар", "Дополнения", 0]
  ];

  return {
    categories,
    products,
    modifiers: mods.map((m, i) => ({
      id: i + 1,
      name: m[0],
      group_name: m[1],
      price: m[2],
      active: 1
    })),
    orders: [],
    next: {
      category: 2,
      product: products.length + 1,
      modifier: mods.length + 1,
      order: 1,
      item: 1
    }
  };
}

function saveData(d) {
  const temp = DB_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(d, null, 2), "utf8");
  fs.renameSync(temp, DB_FILE);
}

function loadData() {
  if (!fs.existsSync(DB_FILE)) {
    const fresh = initialData();
    saveData(fresh);
    return fresh;
  }

  try {
    const d = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));

    d.categories ||= [];
    d.products ||= [];
    d.modifiers ||= [];
    d.orders ||= [];

    d.next = {
      category: 1,
      product: 1,
      modifier: 1,
      order: 1,
      item: 1,
      ...(d.next || {})
    };

    let migrated = false;

    for (const order of d.orders) {
      if (!order.payment_status) {
        order.payment_status = "Оплачен";
        order.payment_method = "Не указано";
        migrated = true;
      }

      for (const item of order.items || []) {
        if (!Array.isArray(item.units)) {
          item.units = Array.from(
            { length: Math.max(1, Number(item.quantity) || 1) },
            () => ({
              id: d.next.item++,
              status: [
                "Новый",
                "Готовится",
                "Готов",
                "Выдан"
              ].includes(order.status)
                ? order.status
                : "Новый"
            })
          );

          migrated = true;
        }
      }
    }

    if (migrated) saveData(d);

    return d;

  } catch (e) {
    const broken = DB_FILE + ".broken-" + Date.now();
    fs.copyFileSync(DB_FILE, broken);

    throw new Error(
      "Файл данных повреждён. Исходная копия сохранена: " +
      path.basename(broken)
    );
  }
}

let data = loadData();

function ensureCatalogDefaults() {
  const defaults = [
    { category: "Холодные напитки", name: "Coca Cola", price: 200 },
    { category: "Холодные напитки", name: "H2O", price: 100 },
    { category: "Холодные напитки", name: "Vinut", price: 180 },
    { category: "Холодные напитки", name: "Вода", price: 120 },
    { category: "Холодные напитки", name: "Вода газ.", price: 120 },
    { category: "Холодные напитки", name: "Милкшейк", price: 400 },
    { category: "Холодные напитки", name: "Морс", price: 150 },
    { category: "Холодные напитки", name: "Сок", price: 150 },
    { category: "Основные блюда", name: "Блинчики", price: 260 },
    { category: "Основные блюда", name: "Мак энд чиз", price: 280 },
    { category: "Основные блюда", name: "Пенне болоньезе", price: 350 },
    { category: "Основные блюда", name: "Пюре с котлетой", price: 280 },
    { category: "Основные блюда", name: "Ролл Лосось", price: 400 },
    { category: "Основные блюда", name: "Салат Цезарь", price: 370 },
    { category: "Основные блюда", name: "Салат Витаминный", price: 220 },
    { category: "Основные блюда", name: "Сэндвич Благо", price: 350 }
  ];

  let changed = false;
  const categoryIds = {};

  for (const name of ["Холодные напитки", "Основные блюда"]) {
    let category = data.categories.find(
      c => c.name.toLowerCase() === name.toLowerCase()
    );

    if (!category) {
      const id = Math.max(
        0,
        ...data.categories.map(c => Number(c.id) || 0)
      ) + 1;

      category = { id, name, sort_order: id };
      data.categories.push(category);
      changed = true;
    }

    categoryIds[name] = category.id;
  }

  for (const item of defaults) {
    const exists = data.products.some(
      p =>
        p.name.trim().toLowerCase() === item.name.toLowerCase() &&
        !p.size
    );

    if (exists) continue;

    const id = Math.max(
      0,
      ...data.products.map(p => Number(p.id) || 0)
    ) + 1;

    data.products.push({
      id,
      name: item.name,
      category_id: categoryIds[item.category],
      size: "",
      volume: "",
      price: item.price,
      active: 1
    });

    changed = true;
  }

  data.next.product = Math.max(
    Number(data.next.product) || 1,
    ...data.products.map(p => Number(p.id) + 1)
  );

  data.next.category = Math.max(
    Number(data.next.category) || 1,
    ...data.categories.map(c => Number(c.id) + 1)
  );

  if (changed) saveData(data);
}

ensureCatalogDefaults();

function ensureMilkshakeModifier() {
  const exists = data.modifiers.some(m =>
    String(m.name).trim().toLowerCase() === "пломбир" &&
    String(m.group_name).trim().toLowerCase() === "пломбир"
  );

  if (exists) return;

  const id = Math.max(
    0,
    ...data.modifiers.map(m => Number(m.id) || 0)
  ) + 1;

  data.modifiers.push({
    id,
    name: "Пломбир",
    group_name: "Пломбир",
    price: 0,
    active: 1
  });

  data.next.modifier = Math.max(
    Number(data.next.modifier) || 1,
    id + 1
  );

  saveData(data);
}

ensureMilkshakeModifier();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function fail(res, message, code = 400) {
  return res.status(code).json({ error: message });
}

function emitUpdate(type) {
  io.emit("data:update", { type });
}

function next(key) {
  return data.next[key]++;
}

function findProduct(id) {
  return data.products.find(p => p.id === Number(id));
}

function findModifier(id) {
  return data.modifiers.find(m => m.id === Number(id));
}

// Товары, которые сразу выдаются гостю и не идут на бар
const NO_BAR_PRODUCT_NAMES = new Set([
  "coca cola",
  "h2o",
  "vinut",
  "вода",
  "вода газ.",
  "морс",
  "сок",
  "блинчики",
  "мак энд чиз",
  "пенне болоньезе",
  "пюре с котлетой",
  "ролл лосось",
  "салат цезарь",
  "салат витаминный",
  "сэндвич благо"
]);

function isNoBarProduct(product) {
  return NO_BAR_PRODUCT_NAMES.has(
    String(product.name || "").trim().toLowerCase()
  );
}

function isMilkshakeProduct(product) {
  return String(product.name || "").trim().toLowerCase() === "милкшейк";
}

// Справочники
app.get("/api/bootstrap", (req, res) => {
  res.json({
    categories: [...data.categories].sort(
      (a, b) => a.sort_order - b.sort_order
    ),
    products: data.products.map(p => ({
      ...p,
      category:
        data.categories.find(c => c.id === p.category_id)?.name || null
    })),
    modifiers: data.modifiers
  });
});

// Заказы
app.get("/api/orders", (req, res) => {
  res.json(
    [...data.orders]
      .sort((a, b) => b.id - a.id)
      .slice(0, Math.min(Number(req.query.limit || 150), 500))
  );
});

// Создание оплаченного заказа
app.post("/api/orders", (req, res) => {
  const {
    items,
    orderType = "С собой",
    tableName = "",
    comment = "",
    employee = "Кассир",
    paymentMethod,
    bonusUsed = 0,
    loyaltyId = null,
    paymentConfirmed = false
  } = req.body || {};

  if (!Array.isArray(items) || !items.length) {
    return fail(res, "Добавьте хотя бы одну позицию");
  }

  if (paymentConfirmed !== true) {
    return fail(res, "Сначала подтвердите оплату в кассе");
  }

  const allowedMethods = [
    "Наличные",
    "Карта",
    "QR-код",
    "Бонусы"
  ];

  if (!allowedMethods.includes(paymentMethod)) {
    return fail(res, "Выберите способ оплаты");
  }

  // Проверка ID программы лояльности
  let normalizedLoyaltyId = null;

  if (
    loyaltyId !== null &&
    loyaltyId !== undefined &&
    loyaltyId !== ""
  ) {
    if (typeof loyaltyId !== "string") {
      return fail(res, "Некорректный ID программы лояльности");
    }

    normalizedLoyaltyId = loyaltyId.trim();

    if (!normalizedLoyaltyId || normalizedLoyaltyId.length > 80) {
      return fail(res, "ID должен содержать от 1 до 80 символов");
    }
  }

  const normalized = [];
  let total = 0;

  for (const item of items) {
    const p = findProduct(item.productId);

    if (!p || !p.active) {
      return fail(res, "Один из товаров больше недоступен");
    }

    const quantity = Math.max(
      1,
      Math.min(99, Math.floor(Number(item.quantity) || 1))
    );

    const isMilkshake = isMilkshakeProduct(p);
    const barRequired = !isNoBarProduct(p);

    const selectedModifiers = (
      Array.isArray(item.modifiers) ? item.modifiers : []
    )
      .map(x => findModifier(x.id))
      .filter(m => m && m.active);

    // Для милкшейка обязательны сироп и пломбир
    if (isMilkshake) {
      const hasSyrup = selectedModifiers.some(m =>
        ["сироп", "сиропы"].includes(
          String(m.group_name || "").trim().toLowerCase()
        )
      );

      const hasPlombir = selectedModifiers.some(m =>
        String(m.group_name || "").trim().toLowerCase() === "пломбир"
      );

      if (!hasSyrup || !hasPlombir) {
        return fail(
          res,
          "Для милкшейка обязательно выберите сироп и пломбир"
        );
      }
    }

    // Расчёт стоимости модификаторов
    const modifiers = selectedModifiers.map(m => {
      const group = String(m.group_name || "")
        .trim()
        .toLowerCase();

      const isFreeMilkshakeModifier =
        isMilkshake &&
        (
          ["сироп", "сиропы"].includes(group) ||
          group === "пломбир"
        );

      return {
        id: m.id,
        name: m.name,
        group_name: m.group_name,
        price: isFreeMilkshakeModifier ? 0 : m.price
      };
    });

    const unitPrice = p.price + modifiers.reduce(
      (sum, m) => sum + m.price,
      0
    );

    total += unitPrice * quantity;

    normalized.push({
      id: next("item"),
      product_id: p.id,
      name: p.name,
      size: p.size,
      quantity,
      unit_price: unitPrice,
      bar_required: barRequired,
      comment: String(item.comment || "").slice(0, 250),
      modifiers,
      units: Array.from(
        { length: quantity },
        () => ({
          id: next("item"),
          status: barRequired ? "Новый" : "Выдан"
        })
      )
    });
  }

  // Расчёт бонусов
  const bonus = Math.max(
    0,
    Math.min(total, Math.round(Number(bonusUsed) || 0))
  );

  if (paymentMethod === "Бонусы" && bonus !== total) {
    return fail(
      res,
      "Для полной оплаты бонусами укажите всю сумму заказа"
    );
  }

  const now = new Date().toISOString();

  const order = {
    id: next("order"),

    status: normalized.some(item => item.bar_required)
      ? "Новый"
      : "Выдан",

    payment_status: "Оплачен",
    payment_method: paymentMethod,
    payment_amount: total - bonus,
    bonus_used: bonus,
    paid_at: now,

    loyalty_id: normalizedLoyaltyId,

    order_type: String(orderType),
    table_name: String(tableName || ""),
    comment: String(comment || "").slice(0, 500),

    total,
    created_at: now,
    updated_at: now,
    employee: String(employee || "Кассир"),
    cancel_reason: null,

    items: normalized
  };

  data.orders.push(order);

  saveData(data);
  emitUpdate("orders");

  res.status(201).json({
    id: order.id,
    total,
    loyaltyId: order.loyalty_id
  });
});

// Изменение общего статуса заказа
app.patch("/api/orders/:id/status", (req, res) => {
  const allowed = [
    "Новый",
    "Готовится",
    "Готов",
    "Выдан",
    "Отменён"
  ];

  const status = String(req.body.status || "");

  if (!allowed.includes(status)) {
    return fail(res, "Недопустимый статус");
  }

  const order = data.orders.find(
    o => o.id === Number(req.params.id)
  );

  if (!order) {
    return fail(res, "Заказ не найден", 404);
  }

  if (order.payment_status !== "Оплачен") {
    return fail(res, "Нельзя отправить неоплаченный заказ на бар");
  }

  if (
    status === "Отменён" &&
    !String(req.body.reason || "").trim()
  ) {
    return fail(res, "Укажите причину отмены");
  }

  order.status = status;
  order.updated_at = new Date().toISOString();

  order.cancel_reason =
    status === "Отменён"
      ? String(req.body.reason).slice(0, 300)
      : null;

  saveData(data);
  emitUpdate("orders");

  res.json({ ok: true });
});

// Изменение статуса отдельной порции
app.patch(
  "/api/orders/:id/items/:itemId/units/:unitId/status",
  (req, res) => {
    const allowed = [
      "Новый",
      "Готовится",
      "Готов",
      "Выдан"
    ];

    const status = String(req.body.status || "");

    if (!allowed.includes(status)) {
      return fail(res, "Недопустимый статус");
    }

    const order = data.orders.find(
      o => o.id === Number(req.params.id)
    );

    if (!order) {
      return fail(res, "Заказ не найден", 404);
    }

    if (order.payment_status !== "Оплачен") {
      return fail(res, "Заказ не оплачен");
    }

    const item = order.items.find(
      i => i.id === Number(req.params.itemId)
    );

    // Защита товаров, которые не готовятся на баре
    if (item && item.bar_required === false) {
      return fail(
        res,
        "Эта позиция не требует приготовления на баре"
      );
    }

    const unit = item?.units?.find(
      u => u.id === Number(req.params.unitId)
    );

    if (!unit) {
      return fail(res, "Напиток не найден", 404);
    }

    unit.status = status;

    const units = order.items.flatMap(
      i => i.units || []
    );

    if (
      units.length &&
      units.every(u => u.status === "Выдан")
    ) {
      order.status = "Выдан";
    } else if (
      units.length &&
      units.every(u =>
        ["Готов", "Выдан"].includes(u.status)
      )
    ) {
      order.status = "Готов";
    } else if (
      units.some(u => u.status !== "Новый")
    ) {
      order.status = "Готовится";
    } else {
      order.status = "Новый";
    }

    order.updated_at = new Date().toISOString();

    saveData(data);
    emitUpdate("orders");

    res.json({
      ok: true,
      status: order.status
    });
  }
);

// Добавление товара
app.post("/api/products", (req, res) => {
  const {
    name,
    categoryId,
    size = "",
    volume = "",
    price
  } = req.body || {};

  if (
    !String(name || "").trim() ||
    !Number.isFinite(Number(price)) ||
    Number(price) < 0
  ) {
    return fail(res, "Проверьте название и цену");
  }

  const p = {
    id: next("product"),
    name: String(name).trim(),
    category_id: categoryId ? Number(categoryId) : null,
    size: String(size),
    volume: String(volume),
    price: Math.round(Number(price)),
    active: 1
  };

  data.products.push(p);

  saveData(data);
  emitUpdate("menu");

  res.status(201).json({ id: p.id });
});

// Изменение товара
app.patch("/api/products/:id", (req, res) => {
  const p = findProduct(req.params.id);

  if (!p) {
    return fail(res, "Товар не найден", 404);
  }

  const b = req.body || {};

  if (b.name !== undefined) {
    p.name = String(b.name);
  }

  if (b.price !== undefined) {
    if (
      !Number.isFinite(Number(b.price)) ||
      Number(b.price) < 0
    ) {
      return fail(res, "Некорректная цена");
    }

    p.price = Math.round(Number(b.price));
  }

  if (b.active !== undefined) {
    p.active = b.active ? 1 : 0;
  }

  if (b.categoryId !== undefined) {
    p.category_id = b.categoryId
      ? Number(b.categoryId)
      : null;
  }

  if (b.size !== undefined) {
    p.size = String(b.size);
  }

  if (b.volume !== undefined) {
    p.volume = String(b.volume);
  }

  saveData(data);
  emitUpdate("menu");

  res.json({ ok: true });
});

// Добавление категории
app.post("/api/categories", (req, res) => {
  const name = String(req.body.name || "").trim();

  if (!name) {
    return fail(res, "Введите название категории");
  }

  if (
    data.categories.some(
      c => c.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    return fail(res, "Такая категория уже существует");
  }

  const c = {
    id: next("category"),
    name,
    sort_order: 99
  };

  data.categories.push(c);

  saveData(data);
  emitUpdate("menu");

  res.status(201).json({ id: c.id });
});

// Добавление дополнения
app.post("/api/modifiers", (req, res) => {
  const {
    name,
    groupName = "Дополнения",
    price = 0
  } = req.body || {};

  if (
    !String(name || "").trim() ||
    !Number.isFinite(Number(price)) ||
    Number(price) < 0
  ) {
    return fail(res, "Проверьте название и цену");
  }

  const m = {
    id: next("modifier"),
    name: String(name).trim(),
    group_name: String(groupName).trim(),
    price: Math.round(Number(price)),
    active: 1
  };

  data.modifiers.push(m);

  saveData(data);
  emitUpdate("menu");

  res.status(201).json({ id: m.id });
});

// Изменение дополнения
app.patch("/api/modifiers/:id", (req, res) => {
  const m = findModifier(req.params.id);

  if (!m) {
    return fail(res, "Дополнение не найдено", 404);
  }

  const b = req.body || {};

  if (b.name !== undefined) {
    m.name = String(b.name);
  }

  if (b.groupName !== undefined) {
    m.group_name = String(b.groupName);
  }

  if (b.price !== undefined) {
    if (
      !Number.isFinite(Number(b.price)) ||
      Number(b.price) < 0
    ) {
      return fail(res, "Некорректная цена");
    }

    m.price = Math.round(Number(b.price));
  }

  if (b.active !== undefined) {
    m.active = b.active ? 1 : 0;
  }

  saveData(data);
  emitUpdate("menu");

  res.json({ ok: true });
});

// Резервная копия
app.get("/api/backup", (req, res) => {
  const dir = path.join(DATA_DIR, "backups");

  fs.mkdirSync(dir, { recursive: true });

  const filename =
    `blago-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;

  const backupPath = path.join(dir, filename);

  fs.copyFileSync(DB_FILE, backupPath);

  res.download(backupPath);
});

// Главная страница
app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

server.listen(PORT, HOST, () => {
  console.log(`blago запущен: http://localhost:${PORT}`);
});
