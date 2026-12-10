
const $ = s => document.querySelector(s);
const money = n => `${Number(n || 0).toLocaleString("ru-RU")} ₽`;

let state = {
  categories: [],
  products: [],
  modifiers: [],
  orders: [],
  cart: [],
  category: "all",
  barTab: "active",
  page: "pos"
};

const socket = io();
socket.on("data:update", () => refresh());

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || "Ошибка запроса");
  }

  return data;
}

async function refresh() {
  try {
    const [base, orders] = await Promise.all([
      api("/api/bootstrap"),
      api("/api/orders")
    ]);

    state.categories = base.categories || [];
    state.products = base.products || [];
    state.modifiers = base.modifiers || [];
    state.orders = Array.isArray(orders) ? orders : [];

    render();
  } catch (e) {
    toast(e.message);
  }
}

function toast(msg) {
  const el = $("#toast");
  if (!el) return;

  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2300);
}

function switchPage(page) {
  state.page = page;

  document.querySelectorAll(".page").forEach(x => {
    x.classList.toggle("active", x.id === `page-${page}`);
  });

  document.querySelectorAll(".nav").forEach(x => {
    x.classList.toggle("active", x.dataset.page === page);
  });

  const names = {
    pos: ["ПРОДАЖИ", "Касса"],
    bar: ["ПРИГОТОВЛЕНИЕ", "Экран бара"],
    orders: ["ИСТОРИЯ", "Заказы"],
    menu: ["СПРАВОЧНИКИ", "Меню"]
  };

  if (names[page]) {
    $("#page-eyebrow").textContent = names[page][0];
    $("#page-title").textContent = names[page][1];
  }

  render();
}

document.querySelectorAll(".nav").forEach(b => {
  b.addEventListener("click", () => switchPage(b.dataset.page));
});

function render() {
  renderCategories();
  renderProducts();
  renderCart();
  renderBar();
  renderOrders();
  renderMenu();

  const barCount = $("#bar-count");
  if (barCount) {
    barCount.textContent = state.orders.filter(o =>
      ["Новый", "Готовится"].includes(o.status)
    ).length;
  }
}

function renderCategories() {
  const tabs = [{ id: "all", name: "Все" }, ...state.categories];
  const host = $("#category-tabs");
  if (!host) return;

  host.innerHTML = tabs.map(c => `
    <button
      class="tab ${String(state.category) === String(c.id) ? "active" : ""}"
      data-cat="${c.id}"
    >${esc(c.name)}</button>
  `).join("");

  host.querySelectorAll("button").forEach(b => {
    b.onclick = () => {
      state.category = b.dataset.cat;
      renderProducts();
      renderCategories();
    };
  });
}

function renderProducts() {
  const host = $("#product-grid");
  if (!host) return;

  const products = state.products.filter(p =>
    p.active &&
    (state.category === "all" ||
      String(p.category_id) === String(state.category))
  );

  host.innerHTML = products.length
    ? products.map(p => `
        <button class="product" data-product="${p.id}">
          <span>
            <span class="product-name">${esc(p.name)}</span>
            <span class="product-meta">
              ${esc([p.size, p.volume].filter(Boolean).join(" · "))}
            </span>
          </span>
          <span class="product-price">${money(p.price)}</span>
        </button>
      `).join("")
    : '<div class="empty">В этой категории пока нет товаров</div>';

  host.querySelectorAll("[data-product]").forEach(b => {
    b.onclick = () => openProduct(Number(b.dataset.product));
  });
}

// Товары, которые сразу выдаются гостю и не требуют приготовления на баре.
// Этот список должен совпадать со списком NO_BAR_PRODUCT_NAMES на сервере.
const PRODUCTS_WITHOUT_MODIFIERS = new Set([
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

function normalizeName(value) {
  return String(value || "").trim().toLowerCase();
}

function isMilkshake(product) {
  return normalizeName(product?.name) === "милкшейк";
}

function isSyrupModifier(modifier) {
  return ["сироп", "сиропы"].includes(
    normalizeName(modifier?.group_name)
  );
}

function isPlombirModifier(modifier) {
  return normalizeName(modifier?.group_name) === "пломбир";
}

function isMilkModifier(modifier) {
  return normalizeName(modifier?.group_name) === "молоко";
}

function isNoBarProduct(item) {
  return item?.bar_required === false ||
    PRODUCTS_WITHOUT_MODIFIERS.has(normalizeName(item?.name));
}

// Сироп и пломбир бесплатны только для Милкшейка.
function getModifierPrice(product, modifier) {
  if (
    isMilkshake(product) &&
    (isSyrupModifier(modifier) || isPlombirModifier(modifier))
  ) {
    return 0;
  }

  return Number(modifier.price || 0);
}

function openProduct(id, draft = {}) {
  const p = state.products.find(x => Number(x.id) === Number(id));
  if (!p) return;

  // Товары без дополнений сразу попадают в корзину.
  if (PRODUCTS_WITHOUT_MODIFIERS.has(normalizeName(p.name))) {
    state.cart.push({
      key: crypto.randomUUID(),
      productId: p.id,
      name: p.name,
      size: p.size,
      volume: p.volume,
      price: Number(p.price),
      quantity: 1,
      modifiers: [],
      comment: ""
    });

    renderCart();
    return;
  }

  const mods = state.modifiers.filter(m => m.active);
  const milkshake = isMilkshake(p);

  const syrups = mods.filter(isSyrupModifier);
  const milks = mods.filter(isMilkModifier);
  const plombirs = mods.filter(isPlombirModifier);

  const otherMods = mods.filter(m =>
    !isSyrupModifier(m) &&
    !isMilkModifier(m) &&
    !isPlombirModifier(m)
  );

  let selectedIds = [...(draft.selectedModifierIds || [])];

  // Для нового Милкшейка автоматически выбираем ванильные варианты.
  if (milkshake && !draft.selectedModifierIds) {
    const defaultSyrup =
      syrups.find(m => /ваниль/i.test(m.name)) || syrups[0];

    const defaultPlombir =
      plombirs.find(m => /ваниль/i.test(m.name)) || plombirs[0];

    selectedIds = [
      defaultSyrup?.id,
      defaultPlombir?.id
    ].filter(id => id !== undefined && id !== null);
  }

  function renderProductModal() {
    const selectedSyrup = syrups.find(m =>
      selectedIds.some(id => Number(id) === Number(m.id))
    );

    const selectedMilk = milks.find(m =>
      selectedIds.some(id => Number(id) === Number(m.id))
    );

    const selectedPlombir = plombirs.find(m =>
      selectedIds.some(id => Number(id) === Number(m.id))
    );

    const groupButton = (key, title, selected) => `
      <button
        type="button"
        class="modifier-option"
        data-modifier-group="${key}"
        style="width:100%;text-align:left;cursor:pointer"
      >
        <span>${title}</span>
        <span style="margin-left:auto">
          ${selected
            ? `${esc(selected.name)} · ${
                milkshake && (key === "syrup" || key === "plombir")
                  ? "Бесплатно"
                  : money(getModifierPrice(p, selected))
              }`
            : "Не выбрано"}
        </span>
        <span>›</span>
      </button>
    `;

    const otherHtml = otherMods.map(m => `
      <label class="modifier-option">
        <input
          type="checkbox"
          data-modifier-id="${m.id}"
          ${selectedIds.some(id => Number(id) === Number(m.id)) ? "checked" : ""}
        >
        <span>${esc(m.name)}</span>
        <span style="margin-left:auto">
          ${m.price ? `+ ${money(m.price)}` : "Бесплатно"}
        </span>
      </label>
    `).join("");

    const missingRequired = milkshake &&
      (!syrups.length || !plombirs.length);

    showModal(
      p.name,
      `
        <div class="muted">
          ${esc(p.size || "")} ${esc(p.volume || "")} · ${money(p.price)}
        </div>

        <label class="field">
          Количество
          <input
            id="pick-qty"
            type="number"
            min="1"
            max="99"
            value="${draft.quantity || 1}"
          >
        </label>

        <div class="field">
          Дополнения

          <div class="modifier-list">
            ${milkshake
              ? groupButton("syrup", "Сироп · обязательно", selectedSyrup)
              : syrups.length
                ? groupButton("syrup", "Сироп", selectedSyrup)
                : ""}

            ${milkshake
              ? groupButton("plombir", "Пломбир · обязательно", selectedPlombir)
              : ""}

            ${milks.length
              ? groupButton("milk", "Молоко", selectedMilk)
              : ""}

            ${otherHtml}

            ${missingRequired
              ? '<div class="muted">Для Милкшейка добавьте активные варианты сиропа и пломбира в справочник.</div>'
              : ""}

            ${!mods.length
              ? '<span class="muted">Нет доступных дополнений</span>'
              : ""}
          </div>
        </div>

        <label class="field">
          Комментарий к позиции
          <input
            id="pick-comment"
            placeholder="Необязательно"
            value="${esc(draft.comment || "")}"
          >
        </label>
      `,
      [{
        label: "Добавить",
        primary: true,
        run: () => {
          const quantity = Math.max(
            1,
            Math.min(99, Number($("#pick-qty").value) || 1)
          );

          if (milkshake) {
            const hasSyrup = selectedIds.some(id =>
              syrups.some(m => Number(m.id) === Number(id))
            );

            const hasPlombir = selectedIds.some(id =>
              plombirs.some(m => Number(m.id) === Number(id))
            );

            if (!syrups.length || !plombirs.length) {
              toast("Добавьте сироп и пломбир в справочник");
              return;
            }

            if (!hasSyrup || !hasPlombir) {
              toast("Для Милкшейка обязательно выберите сироп и пломбир");
              return;
            }
          }

          const otherSelected = [
            ...$("#modal-body").querySelectorAll(
              'input[data-modifier-id]:checked'
            )
          ].map(x => Number(x.dataset.modifierId));

          const modifiers = [...new Set([
            ...selectedIds.filter(id =>
              mods.some(m =>
                Number(m.id) === Number(id) &&
                (
                  isSyrupModifier(m) ||
                  isMilkModifier(m) ||
                  isPlombirModifier(m)
                )
              )
            ),
            ...otherSelected
          ])].map(id => ({ id }));

          state.cart.push({
            key: crypto.randomUUID(),
            productId: p.id,
            name: p.name,
            size: p.size,
            volume: p.volume,
            price: Number(p.price),
            quantity,
            modifiers,
            comment: $("#pick-comment").value
          });

          closeModal();
          renderCart();
        }
      }]
    );

    $("#modal-body")
      .querySelectorAll("[data-modifier-group]")
      .forEach(button => {
        button.addEventListener("click", () => {
          const quantity = Number($("#pick-qty").value) || 1;
          const comment = $("#pick-comment").value;

          openModifierPicker(
            button.dataset.modifierGroup,
            p,
            {
              quantity,
              comment,
              selectedModifierIds: [...selectedIds]
            },
            renderProductModal
          );
        });
      });
  }

  renderProductModal();
}

function openModifierPicker(group, product, draft, returnToProduct) {
  const mods = state.modifiers.filter(m => m.active);
  const milkshake = isMilkshake(product);

  const options = mods.filter(m =>
    group === "syrup" ? isSyrupModifier(m) :
    group === "milk" ? isMilkModifier(m) :
    group === "plombir" ? isPlombirModifier(m) :
    false
  );

  const title = {
    syrup: "Выбор сиропа",
    milk: "Выбор молока",
    plombir: "Выбор пломбира"
  }[group];

  const currentId = draft.selectedModifierIds.find(id =>
    options.some(m => Number(m.id) === Number(id))
  );

  const required = milkshake &&
    (group === "syrup" || group === "plombir");

  showModal(
    title,
    `
      <div class="muted">
        ${required
          ? "Выберите обязательный вариант"
          : "Выберите один вариант"}
      </div>

      <div class="modifier-list">
        ${!required ? `
          <label class="modifier-option">
            <input
              type="radio"
              name="modifier-choice"
              value=""
              ${!currentId ? "checked" : ""}
            >
            <span>
              ${group === "syrup"
                ? "Без сиропа"
                : group === "milk"
                  ? "Без дополнительного молока"
                  : "Без пломбира"}
            </span>
          </label>
        ` : ""}

        ${options.map(m => `
          <label class="modifier-option">
            <input
              type="radio"
              name="modifier-choice"
              value="${m.id}"
              ${Number(currentId) === Number(m.id) ? "checked" : ""}
            >
            <span>${esc(m.name)}</span>
            <span style="margin-left:auto">
              ${milkshake && (group === "syrup" || group === "plombir")
                ? "Бесплатно"
                : m.price ? `+ ${money(m.price)}` : "Бесплатно"}
            </span>
          </label>
        `).join("")}

        ${!options.length
          ? '<div class="muted">Нет доступных вариантов в этой группе.</div>'
          : ""}
      </div>
    `,
    [
      {
        label: "Назад",
        run: () => returnToProduct()
      },
      {
        label: "Подтвердить",
        primary: true,
        run: () => {
          const selected = $("#modal-body")
            .querySelector('input[name="modifier-choice"]:checked');

          const selectedId = selected?.value
            ? Number(selected.value)
            : null;

          if (required && !selectedId) {
            toast("Необходимо выбрать вариант");
            return;
          }

          const groupIds = options.map(m => Number(m.id));

          draft.selectedModifierIds =
            draft.selectedModifierIds.filter(id =>
              !groupIds.includes(Number(id))
            );

          if (selectedId !== null) {
            draft.selectedModifierIds.push(selectedId);
          }

          openProduct(product.id, draft);
        }
      }
    ]
  );
}

// Единый расчёт цены одной позиции.
function getCartItemUnitPrice(item) {
  const selectedIds = (item.modifiers || []).map(x => Number(x.id));

  const modifiers = state.modifiers.filter(m =>
    selectedIds.includes(Number(m.id))
  );

  return Number(item.price || 0) + modifiers.reduce(
    (sum, modifier) => sum + getModifierPrice(item, modifier),
    0
  );
}

// Единый расчёт полной суммы корзины.
function cartTotal() {
  return state.cart.reduce((total, item) => {
    const unitPrice = getCartItemUnitPrice(item);
    return total + unitPrice * Number(item.quantity || 1);
  }, 0);
}

function renderCart() {
  const host = $("#cart-items");
  if (!host) return;

  if (!state.cart.length) {
    host.innerHTML = '<div class="empty">Добавьте товары из меню</div>';
  } else {
    host.innerHTML = state.cart.map(item => {
      const selectedIds = (item.modifiers || []).map(x => Number(x.id));

      const modifiers = state.modifiers.filter(m =>
        selectedIds.includes(Number(m.id))
      );

      const unitPrice = getCartItemUnitPrice(item);

      return `
        <div class="cart-row">
          <div class="cart-row-top">
            <span>
              ${esc(item.name)}
              <span class="muted">${esc(item.size || "")}</span>
            </span>
            <span>${money(unitPrice * Number(item.quantity || 1))}</span>
          </div>

          <div class="cart-sub">
            ${modifiers.map(m => esc(m.name)).join(", ") || "Без дополнений"}
            ${item.comment ? ` · ${esc(item.comment)}` : ""}
          </div>

          <div class="cart-controls">
            <div class="qty">
              <button data-dec="${item.key}">−</button>
              ${item.quantity}
              <button data-inc="${item.key}">+</button>
            </div>
            <button class="remove" data-remove="${item.key}">Удалить</button>
          </div>
        </div>
      `;
    }).join("");
  }

  host.querySelectorAll("[data-dec]").forEach(b => {
    b.onclick = () => changeQty(b.dataset.dec, -1);
  });

  host.querySelectorAll("[data-inc]").forEach(b => {
    b.onclick = () => changeQty(b.dataset.inc, 1);
  });

  host.querySelectorAll("[data-remove]").forEach(b => {
    b.onclick = () => {
      state.cart = state.cart.filter(x => x.key !== b.dataset.remove);
      renderCart();
    };
  });

  const total = $("#cart-total");
  if (total) total.textContent = money(cartTotal());

  const sendButton = $("#send-order");
  if (sendButton) sendButton.disabled = !state.cart.length;
}

function changeQty(key, delta) {
  const item = state.cart.find(x => x.key === key);
  if (!item) return;

  item.quantity += delta;

  if (item.quantity < 1) {
    state.cart = state.cart.filter(x => x.key !== key);
  }

  renderCart();
}

$("#clear-cart").onclick = () => {
  state.cart = [];
  renderCart();
};

$("#send-order").addEventListener("click", openCheckout);

function openCheckout() {
  if (!state.cart.length) return;

  const total = cartTotal();
  let selectedMethod = "Наличные";

  showModal(
    "Способ оплаты",
    `
      <div class="payment-total">
        <span>К оплате</span>
        <strong>${money(total)}</strong>
      </div>

      <div class="payment-methods">
        <button type="button" class="pay-method active" data-method="Наличные">
          <span>Наличные</span>
          <small>Оплата в кассу</small>
        </button>

        <button type="button" class="pay-method" data-method="Карта">
          <span>Карта</span>
          <small>Оплата через терминал</small>
        </button>

        <button type="button" class="pay-method" data-method="QR-код">
          <span>QR-код</span>
          <small>Оплата по QR-коду</small>
        </button>
      </div>
    `,
    [{
      label: "Далее",
      primary: true,
      run: () => openLoyaltyStep(selectedMethod, total)
    }]
  );

  const methods = $("#modal-body").querySelectorAll("[data-method]");

  methods.forEach(button => {
    button.onclick = () => {
      selectedMethod = button.dataset.method;

      methods.forEach(item => {
        item.classList.toggle(
          "active",
          item.dataset.method === selectedMethod
        );
      });
    };
  });
}

function openLoyaltyStep(method, total) {
  showModal(
    "Программа лояльности",
    `
      <div class="payment-total">
        <span>К оплате</span>
        <strong>${money(total)}</strong>
      </div>

      <label class="field">
        ID участника программы
        <input
          id="loyalty-id"
          type="text"
          placeholder="Введите ID"
          autocomplete="off"
        >
      </label>

      <div class="muted payment-note">
        Если у гостя нет программы лояльности, просто пропустите этот шаг.
      </div>
    `,
    [
      {
        label: "Нет программы лояльности",
        run: () => openPaymentConfirmation(method, total, "")
      },
      {
        label: "Продолжить",
        primary: true,
        run: () => {
          const loyaltyId = $("#loyalty-id").value.trim();

          if (!loyaltyId) {
            toast("Введите ID или выберите вариант без программы");
            $("#loyalty-id").focus();
            return;
          }

          openPaymentConfirmation(method, total, loyaltyId);
        }
      }
    ]
  );

  $("#loyalty-id").focus();

  $("#loyalty-id").addEventListener("keydown", event => {
    if (event.key === "Enter") {
      const continueButton = $("#modal-actions")
        .querySelector('[data-action="1"]');

      continueButton?.click();
    }
  });
}

function openPaymentConfirmation(method, total, loyaltyId) {
  window.checkoutState = {
    method,
    bonus: 0,
    total,
    loyaltyId,
    submitting: false
  };

  showModal(
    "Подтверждение оплаты",
    `
      <div class="payment-total">
        <span>К оплате</span>
        <strong>${money(total)}</strong>
      </div>

      <div class="payment-summary">
        <div>
          <span>Способ оплаты</span>
          <b>${esc(method)}</b>
        </div>

        <div>
          <span>Программа лояльности</span>
          <b>${loyaltyId ? `ID ${esc(loyaltyId)}` : "Не используется"}</b>
        </div>
      </div>

      <div class="muted payment-note">
        Проверьте данные заказа и подтвердите оплату.
      </div>
    `,
    [{
      label: "Оплатить",
      primary: true,
      run: submitPaidOrder
    }]
  );
}

const technologyCards = [
  {
    match: /эспрессо/i,
    title: "Эспрессо",
    steps: [
      "Подготовь 18 г молотого кофе.",
      "Настрой выход 32,4–36 г: коэффициент 1,8–2,0.",
      "Установи температуру 93–94 °C и давление 8,5–9 бар.",
      "Приготовь эспрессо за 24–27 секунд."
    ],
    serve: "Подай в стакане «200». Предложи гостю стакан воды."
  },
  {
    match: /американо.*s|американо.*200/i,
    title: "Американо S · 200 мл",
    steps: [
      "Приготовь 2 порции эспрессо.",
      "Добавь 160 мл горячей воды."
    ],
    serve: "Перелей в стакан «200» и надень манжет."
  },
  {
    match: /американо.*m|американо.*300/i,
    title: "Американо M · 300 мл",
    steps: [
      "Приготовь 2 порции эспрессо.",
      "Добавь 260 мл горячей воды."
    ],
    serve: "Перелей в стакан «300» и надень манжет."
  },
  {
    match: /американо.*l|американо.*400/i,
    title: "Американо L · 400 мл",
    steps: [
      "Приготовь 3 порции эспрессо.",
      "Добавь 300 мл горячей воды."
    ],
    serve: "Перелей в стакан «400» и надень манжет."
  },
  {
    match: /капуч.*s|капуч.*200/i,
    title: "Капучино S · 200 мл",
    milk: 150,
    syrup: 10,
    shots: 1,
    serve: "Перелей напиток в стакан «200». Не доливай до самого верха."
  },
  {
    match: /капуч.*m|капуч.*300/i,
    title: "Капучино M · 300 мл",
    milk: 230,
    syrup: 20,
    shots: 2,
    serve: "Перелей напиток в стакан «300»."
  },
  {
    match: /капуч.*l|капуч.*400/i,
    title: "Капучино L · 400 мл",
    milk: 300,
    syrup: 30,
    shots: 2,
    serve: "Перелей напиток в стакан «400». Дополнительный эспрессо — 60 руб."
  },
  {
    match: /латте.*m|латте.*300/i,
    title: "Латте M · 300 мл",
    milk: 250,
    syrup: 15,
    shots: 1,
    serve: "Перелей напиток в стакан «300». Не доливай до самого верха."
  },
  {
    match: /латте.*l|латте.*400/i,
    title: "Латте L · 400 мл",
    milk: 300,
    syrup: 30,
    shots: 2,
    serve: "Перелей напиток в стакан «400»."
  },
  {
    match: /флет.*уайт.*s|флэт.*уайт.*s/i,
    title: "Флэт Уайт S · 200 мл",
    milk: 150,
    syrup: 10,
    shots: 2,
    serve: "Перелей напиток в стакан «200». Не доливай до самого верха."
  },
  {
    match: /флет.*уайт.*l|флэт.*уайт.*l/i,
    title: "Флэт Уайт L · 400 мл",
    milk: 280,
    syrup: 20,
    shots: 4,
    serve: "Перелей напиток в стакан «400»."
  },
  {
    match: /раф.*кофе.*m|раф.*300/i,
    title: "Раф кофе M · 300 мл",
    steps: [
      "Приготовь 1 порцию эспрессо.",
      "Отмерь 230 г сливок и 30 мл сиропа.",
      "Соедини эспрессо, сливки и сироп в питчере.",
      "Взбей всё вместе в питчере."
    ],
    serve: "Перелей в стакан «300»."
  },
  {
    match: /раф.*кофе.*l|раф.*480/i,
    title: "Раф кофе L · 480 мл",
    steps: [
      "Приготовь 2 порции эспрессо.",
      "Отмерь 270 г сливок и 35 мл сиропа.",
      "Соедини эспрессо, сливки и сироп в питчере.",
      "Взбей всё вместе в питчере."
    ],
    serve: "Перелей в стакан «400» (как указано в технологической карте)."
  },
  {
    match: /пряный чай|чай латте/i,
    title: "Пряный чай латте",
    steps: [
      "Поставь стакан на весы и подготовь молоко: 160 / 250 / 300 г в зависимости от размера.",
      "Добавь пряный чай: 20 / 30 / 40 г в зависимости от размера.",
      "Вспень смесь и перелей в стакан."
    ],
    serve: "Подавай в стакане выбранного размера."
  },
  {
    match: /какао/i,
    title: "Какао с зефирками",
    steps: [
      "Поставь питчер на весы и отмерь молоко: 180 / 270 / 300 г в зависимости от размера.",
      "Добавь какао: 20 / 25 / 30 г в зависимости от размера.",
      "Приготовь напиток через весы.",
      "Посыпь сверху 15 г зефирок."
    ],
    serve: "Подай с ложечкой."
  },
  {
    match: /матча|matcha/i,
    title: "Матча латте",
    steps: [
      "Поставь питчер на весы и отмерь молоко: 180 / 280 / 350 г в зависимости от размера.",
      "Добавь матчу: 1,5 / 2 / 2,5 / 3,2 г в зависимости от размера.",
      "Взбей смесь до однородности."
    ],
    serve: "Готовь через весы. Перелей в стакан выбранного размера."
  },
  {
    match: /чай заварной/i,
    title: "Чай заварной",
    steps: [
      "Отмерь 4 г заварки на 400 г воды.",
      "Помести заварку в фильтр-пакет и положи его в стакан.",
      "Залей кипятком.",
      "Завари зелёный чай 2 минуты, остальные виды — 3 минуты."
    ],
    serve: "Подай в стакане «400» с манжетом. Оставь конец пакетика на краю стакана."
  },
  {
    match: /милкшейк|молочный коктейль|коктейль/i,
    title: "Милкшейк",
    steps: [
      "Отмерь 200 мл молока.",
      "Добавь 150 г выбранного пломбира.",
      "Добавь выбранный сироп в соответствии с заказом.",
      "Смешай всё в блендере до однородной консистенции."
    ],
    serve: "Перелей в пластиковый стакан «400»."
  }
];

function buildMilkSteps(tech) {
  return [
    `Приготовь ${tech.shots} ${tech.shots === 1 ? "порцию" : "порции"} эспрессо.`,
    `Если гость заказал сироп, добавь ${tech.syrup} мл сиропа в эспрессо.`,
    `Отмерь ${tech.milk} г молока в питчер и вспень его.`,
    "Влей вспененное молоко в эспрессо."
  ];
}

function getTechnology(item) {
  const name = `${item.name || ""} ${item.size || ""} ${item.volume || ""}`.toLowerCase();

  const card = technologyCards.find(entry =>
    entry.match.test(name)
  );

  if (!card) {
    return {
      title: item.name || "Напиток",
      steps: [
        "Технологическая карта для этого напитка пока не заполнена.",
        "Уточни рецепт у менеджера перед приготовлением."
      ],
      serve: "Проверь размер и дополнения в заказе."
    };
  }

  return {
    ...card,
    steps: card.steps || buildMilkSteps(card)
  };
}

function openTechnologyCard(order, item, unitId) {
  const tech = getTechnology(item);
  const mods = (item.modifiers || [])
    .map(m => esc(m.name))
    .join(", ");

  showModal(
    `Технологическая карта · ${tech.title}`,
    `
      <div class="tech-card">
        <div class="tech-order-line">
          <span>Заказ № ${esc(order.id)}</span>
          <span>${esc(item.size || item.volume || "")}</span>
        </div>

        <section class="tech-section">
          <div class="tech-label">ПОШАГОВОЕ ПРИГОТОВЛЕНИЕ</div>
          <ol class="tech-steps">
            ${tech.steps.map(step => `<li>${esc(step)}</li>`).join("")}
          </ol>
        </section>

        <section class="tech-section">
          <div class="tech-label">ПОДАЧА</div>
          <p>${esc(tech.serve)}</p>
        </section>

        ${mods ? `
          <section class="tech-section">
            <div class="tech-label">ДОПОЛНЕНИЯ К ЗАКАЗУ</div>
            <p>${mods}</p>
          </section>
        ` : ""}

        ${item.comment ? `
          <section class="tech-section">
            <div class="tech-label">КОММЕНТАРИЙ</div>
            <p>${esc(item.comment)}</p>
          </section>
        ` : ""}

        <div class="tech-hint">
          Проверь рецепт и дополнения, затем нажми «Начать приготовление».
        </div>
      </div>
    `,
    [{
      label: "Начать приготовление",
      primary: true,
      run: async () => {
        try {
          await api(
            `/api/orders/${order.id}/items/${item.id}/units/${unitId}/status`,
            {
              method: "PATCH",
              body: JSON.stringify({ status: "Готовится" })
            }
          );

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
}

function renderBar() {
  const host = $("#bar-orders");
  if (!host) return;

  const tabHost = $("#bar-tabs");
  const tabs = tabHost
    ? tabHost.querySelectorAll("[data-status]")
    : [];

  tabs.forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.status === state.barTab
    );
  });

  const drinks = [];

  state.orders.forEach(order => {
    if (!Array.isArray(order.items)) return;

    order.items.forEach(item => {
      // Еда и товары без приготовления на баре не отображаются.
      if (isNoBarProduct(item)) return;

      const units = Array.isArray(item.units) ? item.units : [];

      units.forEach((unit, index) => {
        drinks.push({
          order,
          item,
          unit,
          unitNumber: index + 1,
          unitTotal: units.length
        });
      });
    });
  });

  const filtered = drinks.filter(({ unit }) => {
    if (state.barTab === "active") {
      return ["Новый", "Готовится"].includes(unit.status);
    }

    return unit.status === state.barTab;
  });

  filtered.sort((a, b) =>
    new Date(a.order.created_at) - new Date(b.order.created_at)
  );

  if (!filtered.length) {
    const messages = {
      active: "Активных напитков пока нет",
      "Готов": "Готовых напитков пока нет",
      "Выдан": "Выданных напитков пока нет"
    };

    host.innerHTML = `
      <div class="empty">
        ${messages[state.barTab] || "Нет напитков"}
      </div>
    `;

    return;
  }

  host.innerHTML = filtered.map(entry => {
    const { order, item, unit, unitNumber, unitTotal } = entry;

    const modifiers = (item.modifiers || [])
      .map(m => esc(m.name))
      .join(", ");

    const statusLabels = {
      "Новый": "Новый",
      "Готовится": "Готовится",
      "Готов": "Готов",
      "Выдан": "Выдан"
    };

    let actionButton = "";

    if (unit.status === "Новый") {
      actionButton = `
        <button
          class="primary"
          data-bar-action="start"
          data-order="${order.id}"
          data-item="${item.id}"
          data-unit="${unit.id}"
        >Начать</button>
      `;
    } else if (unit.status === "Готовится") {
      actionButton = `
        <button
          class="primary"
          data-bar-action="ready"
          data-order="${order.id}"
          data-item="${item.id}"
          data-unit="${unit.id}"
        >Готово</button>
      `;
    } else if (unit.status === "Готов") {
      actionButton = `
        <button
          class="primary"
          data-bar-action="issued"
          data-order="${order.id}"
          data-item="${item.id}"
          data-unit="${unit.id}"
        >Выдано</button>
      `;
    }

    return `
      <article class="order-card">
        <div class="order-card-head">
          <span class="order-number">
            № ${esc(order.id)}
          </span>

          <span class="status">
            ${statusLabels[unit.status] || esc(unit.status)}
          </span>
        </div>

        <div class="muted">
          ${new Date(order.created_at).toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit"
          })}
          · ${esc(order.order_type || "С собой")}
          ${order.table_name ? ` · Стол ${esc(order.table_name)}` : ""}
        </div>

        <div class="drink-name">
          ${esc(item.name)}
          <span>${esc(item.size || item.volume || "")}</span>
        </div>

        <div class="muted">
          Напиток ${unitNumber} из ${unitTotal}
        </div>

        ${modifiers ? `
          <div class="cart-sub">
            Дополнения: ${modifiers}
          </div>
        ` : ""}

        ${item.comment ? `
          <div class="cart-sub">
            Комментарий: ${esc(item.comment)}
          </div>
        ` : ""}

        <div class="drink-foot">
          <span class="muted">
            ${unit.status === "Выдан" ? "Заказ выдан" : "BLAGO BAR"}
          </span>
          ${actionButton}
        </div>
      </article>
    `;
  }).join("");

  host.querySelectorAll("[data-bar-action]").forEach(button => {
    button.onclick = async () => {
      const action = button.dataset.barAction;
      const orderId = button.dataset.order;
      const itemId = button.dataset.item;
      const unitId = button.dataset.unit;

      if (action === "start") {
        const order = state.orders.find(
          o => String(o.id) === orderId
        );

        const item = order?.items.find(
          i => String(i.id) === itemId
        );

        if (!order || !item) return;

        openTechnologyCard(order, item, Number(unitId));
        return;
      }

      const nextStatus = {
        ready: "Готов",
        issued: "Выдан"
      }[action];

      if (!nextStatus) return;

      button.disabled = true;

      try {
        await api(
          `/api/orders/${orderId}/items/${itemId}/units/${unitId}/status`,
          {
            method: "PATCH",
            body: JSON.stringify({ status: nextStatus })
          }
        );

        await refresh();

        toast(
          nextStatus === "Готов"
            ? "Напиток готов"
            : "Напиток выдан гостю"
        );
      } catch (e) {
        button.disabled = false;
        toast(e.message);
      }
    };
  });
}

// Переключение вкладок бара.
const barTabs = $("#bar-tabs");

if (barTabs) {
  barTabs.querySelectorAll("[data-status]").forEach(button => {
    button.addEventListener("click", () => {
      state.barTab = button.dataset.status;
      renderBar();
    });
  });
}

function renderOrders() {
  const host = $("#orders-table");
  if (!host) return;

  const q = ($("#order-search")?.value || "").trim();
  const f = $("#order-filter")?.value || "all";

  const rows = state.orders.filter(o =>
    (f === "all" || o.status === f) &&
    (!q || String(o.id).includes(q))
  );

  host.innerHTML = rows.map(o => `
    <tr>
      <td><b>№ ${esc(o.id)}</b></td>
      <td>${new Date(o.created_at).toLocaleString("ru-RU")}</td>
      <td>
        ${(o.items || []).map(i =>
          `${i.quantity} × ${esc(i.name)} ${esc(i.size || "")}`
        ).join(", ")}
      </td>
      <td>
        ${esc(o.order_type || "")}
        ${o.table_name ? ` · ${esc(o.table_name)}` : ""}
      </td>
      <td><b>${money(o.total)}</b></td>
      <td>
        ${esc(o.payment_method || "Старая запись")}
        ${o.bonus_used ? ` · бонусы ${money(o.bonus_used)}` : ""}
      </td>
      <td>
        <span class="status">${esc(o.status)}</span>
        ${o.cancel_reason
          ? `<div class="muted">${esc(o.cancel_reason)}</div>`
          : ""}
      </td>
    </tr>
  `).join("") ||
    '<tr><td colspan="7" class="muted">Заказов нет</td></tr>';
}

$("#order-search").addEventListener("input", renderOrders);
$("#order-filter").addEventListener("change", renderOrders);

function renderMenu() {
  const productsHost = $("#menu-products");
  const modifiersHost = $("#menu-modifiers");
  const categoriesHost = $("#menu-categories");

  if (!productsHost || !modifiersHost || !categoriesHost) return;

  productsHost.innerHTML = state.products.map(p => `
    <div class="menu-row">
      <div>
        <b>${esc(p.name)} ${esc(p.size || "")}</b>
        <small>
          ${esc(p.category || "Без категории")} · ${money(p.price)}
          ${p.active ? "" : "· Скрыт"}
        </small>
      </div>

      <div class="menu-row-actions">
        <button class="mini" data-edit-product="${p.id}">Изменить</button>
        <button class="mini" data-toggle-product="${p.id}">
          ${p.active ? "Скрыть" : "Включить"}
        </button>
      </div>
    </div>
  `).join("");

  modifiersHost.innerHTML = state.modifiers.map(m => `
    <div class="menu-row">
      <div>
        <b>${esc(m.name)}</b>
        <small>
          ${esc(m.group_name)} · ${money(m.price)}
          ${m.active ? "" : "· Скрыто"}
        </small>
      </div>

      <div class="menu-row-actions">
        <button class="mini" data-edit-mod="${m.id}">Изменить</button>
        <button class="mini" data-toggle-mod="${m.id}">
          ${m.active ? "Скрыть" : "Включить"}
        </button>
      </div>
    </div>
  `).join("");

  categoriesHost.innerHTML = state.categories.map(c => `
    <div class="menu-row">${esc(c.name)}</div>
  `).join("");

  document.querySelectorAll("[data-edit-product]").forEach(b => {
    b.onclick = () => editProduct(Number(b.dataset.editProduct));
  });

  document.querySelectorAll("[data-toggle-product]").forEach(b => {
    b.onclick = async () => {
      const p = state.products.find(
        x => x.id === Number(b.dataset.toggleProduct)
      );

      if (!p) return;

      b.disabled = true;

      try {
        await api(`/api/products/${p.id}`, {
          method: "PATCH",
          body: JSON.stringify({ active: !p.active })
        });

        await refresh();
      } catch (e) {
        b.disabled = false;
        toast(e.message);
      }
    };
  });

  document.querySelectorAll("[data-edit-mod]").forEach(b => {
    b.onclick = () => editModifier(Number(b.dataset.editMod));
  });

  document.querySelectorAll("[data-toggle-mod]").forEach(b => {
    b.onclick = async () => {
      const m = state.modifiers.find(
        x => x.id === Number(b.dataset.toggleMod)
      );

      if (!m) return;

      b.disabled = true;

      try {
        await api(`/api/modifiers/${m.id}`, {
          method: "PATCH",
          body: JSON.stringify({ active: !m.active })
        });

        await refresh();
      } catch (e) {
        b.disabled = false;
        toast(e.message);
      }
    };
  });
}

function editProduct(id) {
  const p = state.products.find(x => x.id === id);
  if (!p) return;

  showModal(
    "Изменить товар",
    `
      <label class="field">
        Название
        <input id="f-name" value="${attr(p.name)}">
      </label>

      <label class="field">
        Цена, ₽
        <input id="f-price" type="number" min="0" value="${p.price}">
      </label>

      <label class="field">
        Размер
        <input id="f-size" value="${attr(p.size || "")}">
      </label>

      <label class="field">
        Объём
        <input id="f-volume" value="${attr(p.volume || "")}">
      </label>

      <label class="field">
        Категория
        <select id="f-cat">
          ${state.categories.map(c => `
            <option
              value="${c.id}"
              ${Number(c.id) === Number(p.category_id) ? "selected" : ""}
            >${esc(c.name)}</option>
          `).join("")}
        </select>
      </label>
    `,
    [{
      label: "Сохранить",
      primary: true,
      run: async () => {
        try {
          await api(`/api/products/${id}`, {
            method: "PATCH",
            body: JSON.stringify({
              name: $("#f-name").value,
              price: Number($("#f-price").value),
              size: $("#f-size").value,
              volume: $("#f-volume").value,
              categoryId: Number($("#f-cat").value)
            })
          });

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
}

function editModifier(id) {
  const m = state.modifiers.find(x => x.id === id);
  if (!m) return;

  showModal(
    "Изменить дополнение",
    `
      <label class="field">
        Название
        <input id="m-name" value="${attr(m.name)}">
      </label>

      <label class="field">
        Группа
        <input id="m-group" value="${attr(m.group_name)}">
      </label>

      <label class="field">
        Цена, ₽
        <input id="m-price" type="number" min="0" value="${m.price}">
      </label>
    `,
    [{
      label: "Сохранить",
      primary: true,
      run: async () => {
        try {
          await api(`/api/modifiers/${id}`, {
            method: "PATCH",
            body: JSON.stringify({
              name: $("#m-name").value,
              groupName: $("#m-group").value,
              price: Number($("#m-price").value)
            })
          });

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
}

$("#add-product").onclick = () => {
  showModal(
    "Новый товар",
    `
      <label class="field">
        Название
        <input id="n-name">
      </label>

      <label class="field">
        Цена, ₽
        <input id="n-price" type="number" min="0" value="0">
      </label>

      <label class="field">
        Размер
        <input id="n-size" placeholder="Например, M">
      </label>

      <label class="field">
        Объём
        <input id="n-volume" placeholder="Например, 300 мл">
      </label>

      <label class="field">
        Категория
        <select id="n-cat">
          ${state.categories.map(c => `
            <option value="${c.id}">${esc(c.name)}</option>
          `).join("")}
        </select>
      </label>
    `,
    [{
      label: "Создать",
      primary: true,
      run: async () => {
        try {
          await api("/api/products", {
            method: "POST",
            body: JSON.stringify({
              name: $("#n-name").value,
              price: Number($("#n-price").value),
              size: $("#n-size").value,
              volume: $("#n-volume").value,
              categoryId: Number($("#n-cat").value)
            })
          });

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
};

$("#add-modifier").onclick = () => {
  showModal(
    "Новое дополнение",
    `
      <label class="field">
        Название
        <input id="mn-name">
      </label>

      <label class="field">
        Группа
        <input id="mn-group" value="Дополнения">
      </label>

      <label class="field">
        Цена, ₽
        <input id="mn-price" type="number" min="0" value="0">
      </label>
    `,
    [{
      label: "Создать",
      primary: true,
      run: async () => {
        try {
          await api("/api/modifiers", {
            method: "POST",
            body: JSON.stringify({
              name: $("#mn-name").value,
              groupName: $("#mn-group").value,
              price: Number($("#mn-price").value)
            })
          });

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
};

$("#add-category").onclick = () => {
  showModal(
    "Новая категория",
    `
      <label class="field">
        Название
        <input id="cat-name">
      </label>
    `,
    [{
      label: "Создать",
      primary: true,
      run: async () => {
        try {
          await api("/api/categories", {
            method: "POST",
            body: JSON.stringify({
              name: $("#cat-name").value
            })
          });

          closeModal();
          await refresh();
        } catch (e) {
          toast(e.message);
        }
      }
    }]
  );
};

function showModal(title, body, actions = []) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = body;

  $("#modal-actions").innerHTML = `
    <button type="button" class="primary modal-cancel">
      Отменить
    </button>

    ${actions.map((a, i) => `
      <button
        type="button"
        class="${a.primary ? "primary" : "mini"}"
        data-action="${i}"
      >${a.label}</button>
    `).join("")}
  `;

  $("#modal").classList.remove("hidden");

  $("#modal-actions .modal-cancel").onclick = closeModal;

  $("#modal-actions").querySelectorAll("[data-action]")
    .forEach((button, i) => {
      button.onclick = actions[i].run;
    });
}

function closeModal() {
  $("#modal").classList.add("hidden");
}

$("#modal-close").onclick = closeModal;

$("#modal").addEventListener("click", e => {
  if (e.target.id === "modal") closeModal();
});

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function attr(v) {
  return esc(v).replace(/`/g, "&#96;");
}

function tick() {
  const clock = $("#clock");
  if (!clock) return;

  clock.textContent = new Date().toLocaleString("ru-RU", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

tick();
setInterval(tick, 15000);
refresh();

async function submitPaidOrder() {
  const checkout = window.checkoutState;

  if (!checkout || checkout.submitting) return;

  checkout.submitting = true;

  const btn = $("#modal-actions [data-action='0']");
  if (btn) btn.disabled = true;

  // Запоминаем, есть ли в заказе товары для бара, до очистки корзины.
  const hasBarItems = state.cart.some(item => !isNoBarProduct(item));

  try {
    const r = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: state.cart.map(x => ({
          productId: x.productId,
          quantity: x.quantity,
          modifiers: x.modifiers,
          comment: x.comment
        })),
        orderType: $("#order-type").value,
        tableName: $("#table-name").value,
        comment: $("#order-comment").value,
        paymentMethod: checkout.method,
        bonusUsed: 0,
        loyaltyId: checkout.loyaltyId || null,
        paymentConfirmed: true
      })
    });

    state.cart = [];

    $("#table-name").value = "";
    $("#order-comment").value = "";

    renderCart();
    closeModal();

    delete window.checkoutState;

    toast(
      hasBarItems
        ? `Оплата принята · заказ №${r.id} отправлен на бар`
        : `Оплата принята · заказ №${r.id} выдан`
    );

    await refresh();
  } catch (e) {
    checkout.submitting = false;
    toast(e.message);

    if (btn) btn.disabled = false;
  }
}

// Управление боковой панелью.
const sidebarToggle = document.querySelector("#sidebar-toggle");

if (sidebarToggle) {
  sidebarToggle.addEventListener("click", () => {
    const collapsed = document.body.classList.toggle("sidebar-collapsed");

    sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    sidebarToggle.setAttribute(
      "aria-label",
      collapsed ? "Развернуть меню" : "Свернуть меню"
    );

    sidebarToggle.title = collapsed
      ? "Развернуть меню"
      : "Свернуть меню";

    const toggleText = sidebarToggle.querySelector(".toggle-text");

    if (toggleText) {
      toggleText.textContent = collapsed
        ? "Развернуть меню"
        : "Свернуть меню";
    }
  });
}
