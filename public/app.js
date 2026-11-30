const $ = s => document.querySelector(s);
const money = n => `${Number(n).toLocaleString("ru-RU")} ₽`;
let state = {categories:[],products:[],modifiers:[],orders:[],cart:[],category:"all",barTab:"active",page:"pos"};
const socket = io();
socket.on("data:update", () => refresh());

async function api(url, options={}) {
  const res = await fetch(url,{headers:{"Content-Type":"application/json"},...options});
  const data = await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error || "Ошибка запроса");
  return data;
}
async function refresh(){
  try {
    const [base,orders] = await Promise.all([api("/api/bootstrap"),api("/api/orders")]);
    state.categories=base.categories; state.products=base.products; state.modifiers=base.modifiers; state.orders=orders;
    render();
  } catch(e){ toast(e.message); }
}
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2300);}
function switchPage(page){
  state.page=page;
  document.querySelectorAll(".page").forEach(x=>x.classList.toggle("active",x.id===`page-${page}`));
  document.querySelectorAll(".nav").forEach(x=>x.classList.toggle("active",x.dataset.page===page));
  const names={pos:["ПРОДАЖИ","Касса"],bar:["ПРИГОТОВЛЕНИЕ","Экран бара"],orders:["ИСТОРИЯ","Заказы"],menu:["СПРАВОЧНИКИ","Меню"]};
  $("#page-eyebrow").textContent=names[page][0];$("#page-title").textContent=names[page][1];
  render();
}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>switchPage(b.dataset.page)));
function render(){
  renderCategories();renderProducts();renderCart();renderBar();renderOrders();renderMenu();
  $("#bar-count").textContent=state.orders.filter(o=>["Новый","Готовится"].includes(o.status)).length;
}
function renderCategories(){
  const tabs=[{id:"all",name:"Все"},...state.categories];
  $("#category-tabs").innerHTML=tabs.map(c=>`<button class="tab ${String(state.category)===String(c.id)?"active":""}" data-cat="${c.id}">${esc(c.name)}</button>`).join("");
  $("#category-tabs").querySelectorAll("button").forEach(b=>b.onclick=()=>{state.category=b.dataset.cat;renderProducts();renderCategories();});
}
function renderProducts(){
  const products=state.products.filter(p=>p.active && (state.category==="all"||String(p.category_id)===String(state.category)));
  $("#product-grid").innerHTML=products.length?products.map(p=>`<button class="product" data-product="${p.id}"><span><span class="product-name">${esc(p.name)}</span><span class="product-meta">${esc([p.size,p.volume].filter(Boolean).join(" · "))}</span></span><span class="product-price">${money(p.price)}</span></button>`).join(""):'<div class="empty">В этой категории пока нет товаров</div>';
  $("#product-grid").querySelectorAll("[data-product]").forEach(b=>b.onclick=()=>openProduct(Number(b.dataset.product)));
}
function openProduct(id){
  const p=state.products.find(x=>x.id===id);if(!p)return;
  const mods=state.modifiers.filter(m=>m.active);
  showModal(p.name,`<div class="muted">${esc(p.size)} ${esc(p.volume)} · ${money(p.price)}</div>
    <label class="field">Количество<input id="pick-qty" type="number" min="1" max="99" value="1"></label>
    <div class="field">Дополнения<div class="modifier-list">${mods.map(m=>`<label class="modifier-option"><input type="checkbox" value="${m.id}"><span>${esc(m.name)}</span><span style="margin-left:auto">${m.price?`+ ${money(m.price)}`:"Бесплатно"}</span></label>`).join("")||'<span class="muted">Нет доступных дополнений</span>'}</div></div>
    <label class="field">Комментарий к позиции<input id="pick-comment" placeholder="Необязательно"></label>`,
    [{label:"Добавить",primary:true,run:()=>{
      const quantity=Math.max(1,Math.min(99,Number($("#pick-qty").value)||1));
      const modifiers=[...$("#modal-body").querySelectorAll('input[type="checkbox"]:checked')].map(x=>({id:Number(x.value)}));
      state.cart.push({key:crypto.randomUUID(),productId:p.id,name:p.name,size:p.size,price:p.price,quantity,modifiers,comment:$("#pick-comment").value});
      closeModal();renderCart();
    }}]);
}
function renderCart(){
  const host=$("#cart-items");
  if(!state.cart.length)host.innerHTML='<div class="empty">Добавьте товары из меню</div>';
  else host.innerHTML=state.cart.map(x=>{
    const mod=state.modifiers.filter(m=>x.modifiers.some(a=>a.id===m.id));
    const unit=x.price+mod.reduce((s,m)=>s+m.price,0);
    return `<div class="cart-row"><div class="cart-row-top"><span>${esc(x.name)} <span class="muted">${esc(x.size)}</span></span><span>${money(unit*x.quantity)}</span></div><div class="cart-sub">${mod.map(m=>esc(m.name)).join(", ")||"Без дополнений"}${x.comment?` · ${esc(x.comment)}`:""}</div><div class="cart-controls"><div class="qty"><button data-dec="${x.key}">−</button>${x.quantity}<button data-inc="${x.key}">+</button></div><button class="remove" data-remove="${x.key}">Удалить</button></div></div>`;
  }).join("");
  host.querySelectorAll("[data-dec]").forEach(b=>b.onclick=()=>changeQty(b.dataset.dec,-1));
  host.querySelectorAll("[data-inc]").forEach(b=>b.onclick=()=>changeQty(b.dataset.inc,1));
  host.querySelectorAll("[data-remove]").forEach(b=>b.onclick=()=>{state.cart=state.cart.filter(x=>x.key!==b.dataset.remove);renderCart();});
  const total=state.cart.reduce((s,x)=>{const m=state.modifiers.filter(a=>x.modifiers.some(b=>a.id===b.id));return s+(x.price+m.reduce((a,b)=>a+b.price,0))*x.quantity;},0);
  $("#cart-total").textContent=money(total);$("#send-order").disabled=!state.cart.length;
}
function changeQty(key,d){const x=state.cart.find(x=>x.key===key);if(!x)return;x.quantity+=d;if(x.quantity<1)state.cart=state.cart.filter(a=>a.key!==key);renderCart();}
$("#clear-cart").onclick=()=>{state.cart=[];renderCart();};
function openCheckout(){
  if(!state.cart.length)return;
  const total=cartTotal();
  showModal("Оплата заказа",`<div class="payment-total"><span>К оплате</span><strong>${money(total)}</strong></div>
    <div class="payment-methods"><button type="button" class="pay-method active" data-method="Наличные"><span>Наличные</span><small>Оплата в кассу</small></button><button type="button" class="pay-method" data-method="Карта"><span>Карта</span><small>Оплата через терминал</small></button><button type="button" class="pay-method" data-method="Бонусы"><span>Бонусы</span><small>Полная оплата бонусами</small></button></div>
    <label class="field">Списать бонусы, ₽<input id="bonus-amount" type="number" min="0" max="${total}" step="1" value="0"></label>
    <div class="payment-summary"><div><span>Бонусами</span><b id="bonus-preview">0 ₽</b></div><div><span>Осталось оплатить</span><b id="due-preview">${money(total)}</b></div></div>
    <div class="muted payment-note">Для оплаты картой приложите карту к терминалу. Подтверждение оплаты выполняет кассир.</div>`,[
      {label:"Подтвердить оплату",primary:true,run:submitPaidOrder}
    ]);
  let method="Наличные";
  const methods=[...$("#modal-body").querySelectorAll("[data-method]")];
  const bonusInput=$("#bonus-amount");
  function updatePayment(){
    let bonus=Math.max(0,Math.min(total,Math.round(Number(bonusInput.value)||0)));
    if(method==="Бонусы"){bonus=total;bonusInput.value=String(total);bonusInput.disabled=true;}
    else bonusInput.disabled=false;
    $("#bonus-preview").textContent=money(bonus);
    $("#due-preview").textContent=money(total-bonus);
    methods.forEach(b=>b.classList.toggle("active",b.dataset.method===method));
  }
  methods.forEach(b=>b.onclick=()=>{if(method==="Бонусы"&&b.dataset.method!=="Бонусы")bonusInput.value="0";method=b.dataset.method;updatePayment();});
  bonusInput.oninput=()=>{if(Number(bonusInput.value)>=total){method="Бонусы";}else if(method==="Бонусы"){method="Наличные";}updatePayment();};
  updatePayment();
  window.checkoutState={get method(){return method;},get bonus(){return method==="Бонусы"?total:Math.max(0,Math.min(total,Math.round(Number(bonusInput.value)||0)));},total};
}
function cartTotal(){return state.cart.reduce((s,x)=>{const m=state.modifiers.filter(a=>x.modifiers.some(b=>a.id===b.id));return s+(x.price+m.reduce((a,b)=>a+b.price,0))*x.quantity;},0);}
async function submitPaidOrder(){
  const checkout=window.checkoutState;if(!checkout)return;
  const btn=$("#modal-actions button");if(btn)btn.disabled=true;
  try{
    const r=await api("/api/orders",{method:"POST",body:JSON.stringify({items:state.cart.map(x=>({productId:x.productId,quantity:x.quantity,modifiers:x.modifiers,comment:x.comment})),orderType:$("#order-type").value,tableName:$("#table-name").value,comment:$("#order-comment").value,paymentMethod:checkout.method,bonusUsed:checkout.bonus,paymentConfirmed:true})});
    state.cart=[];$("#table-name").value="";$("#order-comment").value="";renderCart();closeModal();delete window.checkoutState;toast(`Оплата принята · заказ №${r.id} отправлен на бар`);await refresh();
  }catch(e){toast(e.message);if(btn)btn.disabled=false;}
}
$("#send-order").onclick=openCheckout;
function renderBar(){
  const statuses=state.barTab==="active"?["Новый","Готовится"]:[state.barTab];
  const orders=state.orders.filter(o=>statuses.includes(o.status)&&o.payment_status!=="Не оплачен");
  $("#bar-orders").innerHTML=orders.length?orders.map(orderCard).join(""):'<div class="empty">Заказов в этом разделе нет</div>';
  bindOrderActions();
}
function orderCard(o){
  const time=new Date(o.created_at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"});
  const drinks=o.items.flatMap(item=>(item.units||Array.from({length:item.quantity},(_,unit)=>({id:unit+1,status:o.status}))).map((unit,index)=>({item,unit,index})));
  return drinks.map(({item,unit,index})=>{
    const status=unit.status||o.status;
    let action="";
    if(status==="Новый")action='<button class="primary" data-unit-start>Начать</button>';
    if(status==="Готовится")action='<button class="primary" data-unit-status="Готов">Готов</button>';
    if(status==="Готов")action='<button class="primary" data-unit-status="Выдан">Выдан</button>';
    return `<article class="order-card drink-card" data-order="${o.id}" data-item="${item.id}" data-unit="${unit.id}"><div class="order-card-head"><span class="order-number">№ ${o.id}</span><span class="status">${esc(status)}</span></div><div class="muted">${time} · ${esc(o.order_type)}${o.table_name?` · Стол ${esc(o.table_name)}`:""}</div><div class="drink-name">${esc(item.name)} <span>${esc(item.size)}</span></div>${item.modifiers?.length?`<div class="muted">${item.modifiers.map(m=>esc(m.name)).join(", ")}</div>`:""}${item.comment?`<div class="muted">${esc(item.comment)}</div>`:""}${o.comment?`<div class="muted">Заказ: ${esc(o.comment)}</div>`:""}<div class="drink-foot"><span class="muted">Напиток ${index+1} из ${drinks.length}</span>${action}</div></article>`;
  }).join("");
}
function bindOrderActions(){
  document.querySelectorAll("[data-unit-start]").forEach(btn=>btn.onclick=()=>{
    const card=btn.closest("[data-order]");
    const order=state.orders.find(o=>String(o.id)===card.dataset.order);
    const item=order?.items.find(i=>String(i.id)===card.dataset.item);
    if(!order||!item)return;
    openTechnologyCard(order,item,card.dataset.unit);
  });
  document.querySelectorAll("[data-unit-status]").forEach(btn=>btn.onclick=async()=>{
    const card=btn.closest("[data-order]");
    try{await api(`/api/orders/${card.dataset.order}/items/${card.dataset.item}/units/${card.dataset.unit}/status`,{method:"PATCH",body:JSON.stringify({status:btn.dataset.unitStatus})});await refresh();}catch(e){toast(e.message);}
  });
}

const technologyCards = [
  {match:/эспрессо/i,title:"Эспрессо",steps:["Подготовь 18 г молотого кофе.","Настрой выход 32,4–36 г: коэффициент 1,8–2,0.","Установи температуру 93–94 °C и давление 8,5–9 бар.","Приготовь эспрессо за 24–27 секунд."],serve:"Подай в стакане «200». Предложи гостю стакан воды."},
  {match:/американо.*s|американо.*200/i,title:"Американо S · 200 мл",steps:["Приготовь 2 порции эспрессо.","Добавь 160 мл горячей воды."],serve:"Перелей в стакан «200» и надень манжет."},
  {match:/американо.*m|американо.*300/i,title:"Американо M · 300 мл",steps:["Приготовь 2 порции эспрессо.","Добавь 260 мл горячей воды."],serve:"Перелей в стакан «300» и надень манжет."},
  {match:/американо.*l|американо.*400/i,title:"Американо L · 400 мл",steps:["Приготовь 3 порции эспрессо.","Добавь 300 мл горячей воды."],serve:"Перелей в стакан «400» и надень манжет."},
  {match:/капуч.*s|капуч.*200/i,title:"Капучино S · 200 мл",milk:150,syrup:10,shots:1,serve:"Перелей напиток в стакан «200». Не доливай до самого верха."},
  {match:/капуч.*m|капуч.*300/i,title:"Капучино M · 300 мл",milk:230,syrup:20,shots:2,serve:"Перелей напиток в стакан «300»."},
  {match:/капуч.*l|капуч.*400/i,title:"Капучино L · 400 мл",milk:300,syrup:30,shots:2,serve:"Перелей напиток в стакан «400». Дополнительный эспрессо — 60 руб."},
  {match:/латте.*m|латте.*300/i,title:"Латте M · 300 мл",milk:250,syrup:15,shots:1,serve:"Перелей напиток в стакан «300». Не доливай до самого верха."},
  {match:/латте.*l|латте.*400/i,title:"Латте L · 400 мл",milk:300,syrup:30,shots:2,serve:"Перелей напиток в стакан «400»."},
  {match:/флет.*уайт.*s|флэт.*уайт.*s/i,title:"Флэт Уайт S · 200 мл",milk:150,syrup:10,shots:2,serve:"Перелей напиток в стакан «200». Не доливай до самого верха."},
  {match:/флет.*уайт.*l|флэт.*уайт.*l/i,title:"Флэт Уайт L · 400 мл",milk:280,syrup:20,shots:4,serve:"Перелей напиток в стакан «400»."},
  {match:/раф.*кофе.*m|раф.*300/i,title:"Раф кофе M · 300 мл",steps:["Приготовь 1 порцию эспрессо.","Отмерь 230 г сливок и 30 мл сиропа.","Соедини эспрессо, сливки и сироп в питчере.","Взбей всё вместе в питчере."],serve:"Перелей в стакан «300»."},
  {match:/раф.*кофе.*l|раф.*480/i,title:"Раф кофе L · 480 мл",steps:["Приготовь 2 порции эспрессо.","Отмерь 270 г сливок и 35 мл сиропа.","Соедини эспрессо, сливки и сироп в питчере.","Взбей всё вместе в питчере."],serve:"Перелей в стакан «400» (как указано в технологической карте)."},
  {match:/пряный чай|чай латте/i,title:"Пряный чай латте",steps:["Поставь стакан на весы и подготовь молоко: 160 / 250 / 300 г в зависимости от размера.","Добавь пряный чай: 20 / 30 / 40 г в зависимости от размера.","Вспень смесь и перелей в стакан."],serve:"Подавай в стакане выбранного размера."},
  {match:/какао/i,title:"Какао с зефирками",steps:["Поставь питчер на весы и отмерь молоко: 180 / 270 / 300 г в зависимости от размера.","Добавь какао: 20 / 25 / 30 г в зависимости от размера.","Приготовь напиток через весы.","Посыпь сверху 15 г зефирок."],serve:"Подай с ложечкой."},
  {match:/матча|matcha/i,title:"Матча латте",steps:["Поставь питчер на весы и отмерь молоко: 180 / 280 / 350 г в зависимости от размера.","Добавь матчу: 1,5 / 2 / 2,5 / 3,2 г в зависимости от размера.","Взбей смесь до однородности."],serve:"Готовь через весы. Перелей в стакан выбранного размера."},
  {match:/чай заварной/i,title:"Чай заварной",steps:["Отмерь 4 г заварки на 400 г воды.","Помести заварку в фильтр-пакет и положи его в стакан.","Залей кипятком.","Завари зелёный чай 2 минуты, остальные виды — 3 минуты."],serve:"Подай в стакане «400» с манжетом. Оставь конец пакетика на краю стакана."},
  {match:/молочный коктейль|коктейль/i,title:"Молочный коктейль",steps:["Отмерь 200 мл молока.","Добавь 150 г мороженого.","Добавь 20 мл ванильного или другого выбранного сиропа.","Смешай всё в блендере до однородной консистенции."],serve:"Перелей в пластиковый стакан «400»."}
];
function buildMilkSteps(tech){
  return [
    `Приготовь ${tech.shots} ${tech.shots===1?"порцию":"порции"} эспрессо.`,
    `Если гость заказал сироп, добавь ${tech.syrup} мл сиропа в эспрессо.`,
    `Отмерь ${tech.milk} г молока в питчер и вспень его.`,
    "Влей вспененное молоко в эспрессо."
  ];
}
function getTechnology(item){
  const name=`${item.name||""} ${item.size||""} ${item.volume||""}`.toLowerCase();
  const card=technologyCards.find(entry=>entry.match.test(name));
  if(!card)return {title:item.name||"Напиток",steps:["Технологическая карта для этого напитка пока не заполнена.","Уточни рецепт у менеджера перед приготовлением."],serve:"Проверь размер и дополнения в заказе."};
  return {...card,steps:card.steps||buildMilkSteps(card)};
}
function openTechnologyCard(order,item,unitId){
  const tech=getTechnology(item);
  const mods=(item.modifiers||[]).map(m=>esc(m.name)).join(", ");
  showModal(`Технологическая карта · ${tech.title}`,`<div class="tech-card"><div class="tech-order-line"><span>Заказ № ${esc(order.id)}</span><span>${esc(item.size||item.volume||"")}</span></div><section class="tech-section"><div class="tech-label">ПОШАГОВОЕ ПРИГОТОВЛЕНИЕ</div><ol class="tech-steps">${tech.steps.map(step=>`<li>${esc(step)}</li>`).join("")}</ol></section><section class="tech-section"><div class="tech-label">ПОДАЧА</div><p>${esc(tech.serve)}</p></section>${mods?`<section class="tech-section"><div class="tech-label">ДОПОЛНЕНИЯ К ЗАКАЗУ</div><p>${mods}</p></section>`:""}${item.comment?`<section class="tech-section"><div class="tech-label">КОММЕНТАРИЙ</div><p>${esc(item.comment)}</p></section>`:""}<div class="tech-hint">Проверь рецепт и дополнения, затем нажми «Начать приготовление».</div></div>`,[
    {label:"Начать приготовление",primary:true,run:async()=>{try{await api(`/api/orders/${order.id}/items/${item.id}/units/${unitId}/status`,{method:"PATCH",body:JSON.stringify({status:"Готовится"})});closeModal();await refresh();}catch(e){toast(e.message);}}}
  ]);
}

function renderOrders(){
  const q=($("#order-search")?.value||"").trim();const f=$("#order-filter")?.value||"all";
  const rows=state.orders.filter(o=>(f==="all"||o.status===f)&&(!q||String(o.id).includes(q)));
  $("#orders-table").innerHTML=rows.map(o=>`<tr><td><b>№ ${o.id}</b></td><td>${new Date(o.created_at).toLocaleString("ru-RU")}</td><td>${o.items.map(i=>`${i.quantity} × ${esc(i.name)} ${esc(i.size)}`).join(", ")}</td><td>${esc(o.order_type)}${o.table_name?` · ${esc(o.table_name)}`:""}</td><td><b>${money(o.total)}</b></td><td>${esc(o.payment_method||"Старая запись")}${o.bonus_used?` · бонусы ${money(o.bonus_used)}`:""}</td><td><span class="status">${esc(o.status)}</span>${o.cancel_reason?`<div class="muted">${esc(o.cancel_reason)}</div>`:""}</td></tr>`).join("")||'<tr><td colspan="7" class="muted">Заказов нет</td></tr>';
}
$("#order-search").addEventListener("input",renderOrders);$("#order-filter").addEventListener("change",renderOrders);
function renderMenu(){
  $("#menu-products").innerHTML=state.products.map(p=>`<div class="menu-row"><div><b>${esc(p.name)} ${esc(p.size)}</b><small>${esc(p.category||"Без категории")} · ${money(p.price)} ${p.active?"":"· Скрыт"}</small></div><div class="menu-row-actions"><button class="mini" data-edit-product="${p.id}">Изменить</button><button class="mini" data-toggle-product="${p.id}">${p.active?"Скрыть":"Включить"}</button></div></div>`).join("");
  $("#menu-modifiers").innerHTML=state.modifiers.map(m=>`<div class="menu-row"><div><b>${esc(m.name)}</b><small>${esc(m.group_name)} · ${money(m.price)} ${m.active?"":"· Скрыто"}</small></div><div class="menu-row-actions"><button class="mini" data-edit-mod="${m.id}">Изменить</button><button class="mini" data-toggle-mod="${m.id}">${m.active?"Скрыть":"Включить"}</button></div></div>`).join("");
  $("#menu-categories").innerHTML=state.categories.map(c=>`<div class="menu-row">${esc(c.name)}</div>`).join("");
  document.querySelectorAll("[data-edit-product]").forEach(b=>b.onclick=()=>editProduct(Number(b.dataset.editProduct)));
  document.querySelectorAll("[data-toggle-product]").forEach(b=>b.onclick=async()=>{const p=state.products.find(x=>x.id===Number(b.dataset.toggleProduct));await api(`/api/products/${p.id}`,{method:"PATCH",body:JSON.stringify({active:!p.active})});});
  document.querySelectorAll("[data-edit-mod]").forEach(b=>b.onclick=()=>editModifier(Number(b.dataset.editMod)));
  document.querySelectorAll("[data-toggle-mod]").forEach(b=>b.onclick=async()=>{const m=state.modifiers.find(x=>x.id===Number(b.dataset.toggleMod));await api(`/api/modifiers/${m.id}`,{method:"PATCH",body:JSON.stringify({active:!m.active})});});
}
function editProduct(id){
  const p=state.products.find(x=>x.id===id);
  showModal("Изменить товар",`<label class="field">Название<input id="f-name" value="${attr(p.name)}"></label><label class="field">Цена, ₽<input id="f-price" type="number" min="0" value="${p.price}"></label><label class="field">Размер<input id="f-size" value="${attr(p.size)}"></label><label class="field">Объём<input id="f-volume" value="${attr(p.volume)}"></label><label class="field">Категория<select id="f-cat">${state.categories.map(c=>`<option value="${c.id}" ${c.id===p.category_id?"selected":""}>${esc(c.name)}</option>`).join("")}</select></label>`,
  [{label:"Сохранить",primary:true,run:async()=>{try{await api(`/api/products/${id}`,{method:"PATCH",body:JSON.stringify({name:$("#f-name").value,price:Number($("#f-price").value),size:$("#f-size").value,volume:$("#f-volume").value,categoryId:Number($("#f-cat").value)})});closeModal();}catch(e){toast(e.message);}}}]);
}
function editModifier(id){
  const m=state.modifiers.find(x=>x.id===id);
  showModal("Изменить дополнение",`<label class="field">Название<input id="m-name" value="${attr(m.name)}"></label><label class="field">Группа<input id="m-group" value="${attr(m.group_name)}"></label><label class="field">Цена, ₽<input id="m-price" type="number" min="0" value="${m.price}"></label>`,
  [{label:"Сохранить",primary:true,run:async()=>{try{await api(`/api/modifiers/${id}`,{method:"PATCH",body:JSON.stringify({name:$("#m-name").value,groupName:$("#m-group").value,price:Number($("#m-price").value)})});closeModal();}catch(e){toast(e.message);}}}]);
}
$("#add-product").onclick=()=>showModal("Новый товар",`<label class="field">Название<input id="n-name"></label><label class="field">Цена, ₽<input id="n-price" type="number" min="0" value="0"></label><label class="field">Размер<input id="n-size" placeholder="Например, M"></label><label class="field">Объём<input id="n-volume" placeholder="Например, 300 мл"></label><label class="field">Категория<select id="n-cat">${state.categories.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>`,[{label:"Создать",primary:true,run:async()=>{try{await api("/api/products",{method:"POST",body:JSON.stringify({name:$("#n-name").value,price:Number($("#n-price").value),size:$("#n-size").value,volume:$("#n-volume").value,categoryId:Number($("#n-cat").value)})});closeModal();}catch(e){toast(e.message);}}}]);
$("#add-modifier").onclick=()=>showModal("Новое дополнение",`<label class="field">Название<input id="mn-name"></label><label class="field">Группа<input id="mn-group" value="Дополнения"></label><label class="field">Цена, ₽<input id="mn-price" type="number" min="0" value="0"></label>`,[{label:"Создать",primary:true,run:async()=>{try{await api("/api/modifiers",{method:"POST",body:JSON.stringify({name:$("#mn-name").value,groupName:$("#mn-group").value,price:Number($("#mn-price").value)})});closeModal();}catch(e){toast(e.message);}}}]);
$("#add-category").onclick=()=>showModal("Новая категория",`<label class="field">Название<input id="cat-name"></label>`,[{label:"Создать",primary:true,run:async()=>{try{await api("/api/categories",{method:"POST",body:JSON.stringify({name:$("#cat-name").value})});closeModal();}catch(e){toast(e.message);}}}]);
function showModal(title,body,actions=[]){$("#modal-title").textContent=title;$("#modal-body").innerHTML=body;$("#modal-actions").innerHTML=actions.map((a,i)=>`<button class="${a.primary?"primary":"mini"}" data-action="${i}">${a.label}</button>`).join("");$("#modal").classList.remove("hidden");$("#modal-actions").querySelectorAll("button").forEach((b,i)=>b.onclick=actions[i].run);}
function closeModal(){$("#modal").classList.add("hidden");}
$("#modal-close").onclick=closeModal;$("#modal").addEventListener("click",e=>{if(e.target.id==="modal")closeModal();});
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function attr(v){return esc(v).replace(/`/g,"&#96;");}
function tick(){$("#clock").textContent=new Date().toLocaleString("ru-RU",{weekday:"short",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});}
tick();setInterval(tick,15000);refresh();
