
/*
  AppGestao - PWA Offline v1
  - IndexedDB stores users, products, sales
  - Login/Cadastro local
  - Products independent, sales decrement stock
*/

const DB_NAME = 'appgestaoDB';
const DB_VER = 1;
let db;
let currentUser = null;

function openDB(){
  return new Promise((res,rej)=>{
    const rq = indexedDB.open(DB_NAME, DB_VER);
    rq.onupgradeneeded = e => {
      const idb = e.target.result;
      if(!idb.objectStoreNames.contains('users')) idb.createObjectStore('users',{keyPath:'email'});
      if(!idb.objectStoreNames.contains('products')) idb.createObjectStore('products',{keyPath:'id', autoIncrement:true});
      if(!idb.objectStoreNames.contains('sales')) idb.createObjectStore('sales',{keyPath:'id', autoIncrement:true});
    };
    rq.onsuccess = e => { db = e.target.result; res(db); };
    rq.onerror = e => rej(e);
  });
}
function storeTx(store, mode='readonly'){ return db.transaction(store, mode).objectStore(store); }
function add(store, data){ return new Promise((res,rej)=>{ const s = storeTx(store,'readwrite'); const r=s.add(data); r.onsuccess=()=>res(r.result); r.onerror=e=>rej(e); });}
function put(store, data){ return new Promise((res,rej)=>{ const s = storeTx(store,'readwrite'); const r=s.put(data); r.onsuccess=()=>res(r.result); r.onerror=e=>rej(e); });}
function getAll(store){ return new Promise((res,rej)=>{ const s=storeTx(store); const r=s.getAll(); r.onsuccess=()=>res(r.result||[]); r.onerror=e=>rej(e); });}
function getByKey(store,key){ return new Promise((res,rej)=>{ const s=storeTx(store); const r=s.get(key); r.onsuccess=()=>res(r.result); r.onerror=e=>rej(e); });}
function del(store,key){ return new Promise((res,rej)=>{ const s=storeTx(store,'readwrite'); const r=s.delete(key); r.onsuccess=()=>res(); r.onerror=e=>rej(e); });}

// Simple obfuscation (not secure) for local password
function simpleHash(s){ let h=0; for(let i=0;i<s.length;i++){h=(h<<5)-h+s.charCodeAt(i); h |=0;} return h.toString(16); }

// UI helpers
const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);
function show(sel){ $(sel).style.display='block'; }
function hide(sel){ $(sel).style.display='none'; }

async function init(){
  await openDB();
  bindAuth();
  bindUI();
  if('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(()=>{});
  // show login by default
  show('#auth-panel'); hide('#app-panel');
}
function bindAuth(){
  $('#mode-toggle').addEventListener('click', ()=>{
    const mode = $('#auth-mode').value;
    if(mode==='login'){ $('#auth-mode').value='register'; $('#auth-title').textContent='Criar Conta'; $('#auth-submit').textContent='Cadastrar'; $('#auth-switch').textContent='Já tem conta? Entrar'; $('#name-row').style.display='block'; }
    else { $('#auth-mode').value='login'; $('#auth-title').textContent='Entrar'; $('#auth-submit').textContent='Entrar'; $('#auth-switch').textContent='Ainda não tem conta? Cadastre-se'; $('#name-row').style.display='none'; }
  });
  $('#auth-form').addEventListener('submit', async (e)=>{
    e.preventDefault();
    const mode = $('#auth-mode').value;
    const email = $('#auth-email').value.trim();
    const pass = $('#auth-pass').value;
    const name = $('#auth-name').value.trim();
    if(!email || !pass){ alert('Preencha e-mail e senha'); return; }
    const users = await getAll('users');
    if(mode==='register'){
      if(users.find(u=>u.email===email)){ alert('Email já existe'); return; }
      await add('users',{email, name, passHash:simpleHash(pass)});
      alert('Conta criada. Faça login.');
      $('#auth-mode').value='login'; $('#auth-submit').textContent='Entrar'; $('#auth-title').textContent='Entrar'; $('#name-row').style.display='none'; $('#auth-form').reset();
      return;
    } else {
      const u = users.find(u=>u.email===email && u.passHash===simpleHash(pass));
      if(!u){ alert('Credenciais inválidas'); return; }
      currentUser = u.email;
      $('#user-name').textContent = u.name || u.email;
      hide('#auth-panel'); show('#app-panel'); loadApp();
    }
  });
  $('#auth-switch').addEventListener('click', ()=> $('#mode-toggle').click());
}

function bindUI(){
  // tabs
  $$('.tab').forEach(t=> t.addEventListener('click', (e)=>{
    $$('.tab').forEach(x=>x.classList.remove('active'));
    e.currentTarget.classList.add('active');
    const target = e.currentTarget.dataset.target;
    $$('.screen').forEach(s=> s.style.display = s.id===target ? 'block' : 'none');
    if(target==='screen-products') loadProducts();
    if(target==='screen-sales') loadSales();
    if(target==='screen-reports') renderReports();
  }));
  // product form
  $('#product-form').addEventListener('submit', async e=>{
    e.preventDefault();
    const name = $('#p-name').value.trim();
    const cost = parseFloat($('#p-cost').value);
    const price = parseFloat($('#p-price').value);
    const qty = parseInt($('#p-qty').value);
    if(!name || isNaN(cost)||isNaN(price)||isNaN(qty)){ alert('Dados inválidos'); return; }
    await add('products',{owner:currentUser, name, cost, price, qty});
    $('#product-form').reset();
    loadProducts();
    renderSummary();
  });
  // sale form
  $('#sale-form').addEventListener('submit', async e=>{
    e.preventDefault();
    const id = parseInt($('#sale-product').value);
    const qty = parseInt($('#sale-qty').value);
    if(isNaN(id)||isNaN(qty)||qty<=0){ alert('Escolha produto e quantidade válida'); return; }
    const prod = await getByKey('products', id);
    if(!prod){ alert('Produto não encontrado'); return; }
    if(prod.owner !== currentUser){ alert('Produto não pertence a este usuário'); return; }
    if(prod.qty < qty){ alert('Estoque insuficiente'); return; }
    // create sale
    const total = prod.price * qty;
    await add('sales',{owner:currentUser, productId:id, name:prod.name, qty, price:prod.price, total, date:new Date().toISOString()});
    // decrement stock
    prod.qty = prod.qty - qty;
    await put('products', prod);
    $('#sale-form').reset();
    loadProducts();
    loadSales();
    renderSummary();
  });
  // export/import
  $('#export-btn').addEventListener('click', async ()=>{
    const products = (await getAll('products')).filter(p=>p.owner===currentUser);
    const sales = (await getAll('sales')).filter(s=>s.owner===currentUser);
    const payload = {version:1, products, sales, exportedAt:new Date().toISOString()};
    const blob = new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download='backup_appgestao.json'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    alert('Backup gerado (Downloads).');
  });
  $('#import-file').addEventListener('change', async e=>{
    const f = e.target.files[0];
    if(!f) return;
    const text = await f.text();
    try{
      const data = JSON.parse(text);
      if(data.products){
        for(const p of data.products){
          const clone = {owner: currentUser, name:p.name, cost:p.cost, price:p.price, qty:p.qty};
          await add('products', clone);
        }
      }
      if(data.sales){
        for(const s of data.sales){
          const clone = {owner: currentUser, productId:s.productId, name:s.name, qty:s.qty, price:s.price, total:s.total, date:s.date};
          await add('sales', clone);
        }
      }
      alert('Importação concluída.');
      loadProducts(); loadSales(); renderSummary();
    }catch(err){ alert('Arquivo inválido'); }
  });
  // side export/import
  $('#export-btn-side').addEventListener('click', ()=>$('#export-btn').click());
  $('#import-file-side').addEventListener('change', e=>$('#import-file').files = e.target.files);
  // logout
  $('#logout-btn').addEventListener('click', ()=>{
    currentUser = null;
    hide('#app-panel'); show('#auth-panel'); $('#auth-form').reset();
  });
}

async function loadApp(){
  await loadProducts();
  await loadSales();
  renderSummary();
  document.querySelector('.tab[data-target="screen-products"]').click();
}

async function loadProducts(){
  const list = await getAll('products');
  const prods = list.filter(p=>p.owner===currentUser);
  const tbody = $('#products-tbody'); tbody.innerHTML='';
  for(const p of prods){
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${p.name}</td><td>${p.cost.toFixed(2)}</td><td>${p.price.toFixed(2)}</td><td>${p.qty}</td>
      <td>
        <button class="actions" data-id="${p.id}" data-act="edit">Editar</button>
        <button class="actions" data-id="${p.id}" data-act="del">Remover</button>
      </td>`;
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('.actions').forEach(btn=>{
    btn.addEventListener('click', async e=>{
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      if(act==='del'){ if(confirm('Remover produto?')){ await del('products', id); loadProducts(); renderSummary(); } }
      else if(act==='edit'){
        const p = prods.find(x=>x.id===id);
        const name = prompt('Nome', p.name); const cost = parseFloat(prompt('Custo', p.cost)); const price = parseFloat(prompt('Preço venda', p.price)); const qty = parseInt(prompt('Quantidade', p.qty));
        if(name && !isNaN(cost) && !isNaN(price) && !isNaN(qty)){ p.name=name; p.cost=cost; p.price=price; p.qty=qty; await put('products', p); loadProducts(); renderSummary(); } else alert('Dados inválidos');
      }
    });
  });
  const sel = $('#sale-product'); sel.innerHTML = '<option value="">Selecione...</option>';
  for(const p of prods) sel.innerHTML += `<option value="${p.id}">${p.name} — ${p.qty} unidades</option>`;
  $('#no-products-note') && ($('#no-products-note').style.display = prods.length===0 ? 'block' : 'none');
  $('#total-products') && ($('#total-products').textContent = prods.length + ' produtos cadastrados');
}

async function loadSales(){
  const list = await getAll('sales');
  const sales = list.filter(s=>s.owner===currentUser).sort((a,b)=> new Date(b.date)-new Date(a.date));
  const tbody = $('#sales-tbody'); tbody.innerHTML='';
  for(const s of sales){
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${new Date(s.date).toLocaleString()}</td><td>${s.name}</td><td>${s.qty}</td><td>${s.price.toFixed(2)}</td><td>${s.total.toFixed(2)}</td>`;
    tbody.appendChild(tr);
  }
  $('#no-sales-note') && ($('#no-sales-note').style.display = sales.length===0 ? 'block' : 'none');
  const revenue = sales.reduce((acc,s)=>acc+s.total,0);
  $('#sales-count') && ($('#sales-count').textContent = sales.length + ' vendas');
  $('#sales-revenue') && ($('#sales-revenue').textContent = revenue.toFixed(2));
}

async function renderSummary(){
  const prods = (await getAll('products')).filter(p=>p.owner===currentUser);
  const sales = (await getAll('sales')).filter(s=>s.owner===currentUser);
  const totalQty = prods.reduce((s,p)=>s+p.qty,0);
  const capital = prods.reduce((s,p)=>s + (p.cost * p.qty), 0);
  const revenue = sales.reduce((s,t)=>s + (t.total), 0);
  const profit = revenue - capital;
  $('#card-stock') && ($('#card-stock').textContent = totalQty);
  $('#card-capital') && ($('#card-capital').textContent = capital.toFixed(2));
  $('#card-revenue') && ($('#card-revenue').textContent = revenue.toFixed(2));
  $('#card-profit') && ($('#card-profit').textContent = profit.toFixed(2));
  $('#total-products') && ($('#total-products').textContent = prods.length + ' produtos cadastrados');
}

// init
document.addEventListener('DOMContentLoaded', init);
