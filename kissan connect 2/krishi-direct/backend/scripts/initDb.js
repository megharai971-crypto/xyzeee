const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { exec, query } = require('../config/db');

const DEMO_PASSWORD = 'Demo@123';

async function applySchema() {
  const schema = fs.readFileSync(path.join(__dirname, '../../database/schema.sql'), 'utf8');
  await exec(schema);
}

async function ensureSeeded() {
  await applySchema();
  const { rows } = await query(`SELECT COUNT(*)::int AS c FROM users`);
  if (rows[0] && rows[0].c > 0) {
    console.log('[db] Seed already present');
    return;
  }
  await seed();
  console.log('[db] Demo seed loaded. Password for all demo accounts: Demo@123');
}

async function ins(sql, params) {
  const { rows } = await query(sql, params);
  return rows[0];
}

async function seed() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const admin = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'admin') RETURNING id`,
    ['admin@krishidirect.demo', hash, 'Platform Admin (DEMO)', '9800000001']
  );

  const farmers = [];
  const farmerDefs = [
    ['ramesh.patil@krishidirect.demo', 'Ramesh Patil', '9822011111', 'Patil Organic Farm', 'Niphad', 'Nashik', 'Maharashtra', '422303', 20.0797, 74.1102, true, 'Drip-irrigated tomato and onion farm on the Godavari belt.'],
    ['sunita.devi@krishidirect.demo', 'Sunita Devi', '9815022222', 'Khet Se Ghar', 'Nabha', 'Patiala', 'Punjab', '147201', 30.3745, 76.1484, true, 'Family wheat and vegetable plots with FPO membership.'],
    ['arjun.reddy@krishidirect.demo', 'Arjun Reddy', '9849033333', 'Rayalaseema Orchards', 'Kadiri', 'Anantapur', 'Andhra Pradesh', '515591', 14.1111, 78.1597, false, 'Mango and pomegranate groves supplying Hyderabad mandis.'],
    ['meena.sharma@krishidirect.demo', 'Meena Sharma', '9414044444', 'Hadoti Greens', 'Digod', 'Kota', 'Rajasthan', '325201', 25.2138, 75.8648, true, 'Coriander, garlic and seasonal vegetables.'],
    ['prakash.gaikwad@krishidirect.demo', 'Prakash Gaikwad', '9870055555', 'Sahyadri Hills Produce', 'Wai', 'Satara', 'Maharashtra', '412803', 17.952, 73.891, false, 'Hill vegetables and strawberries for Pune buyers.'],
  ];
  for (const f of farmerDefs) {
    const u = await ins(
      `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'farmer') RETURNING id`,
      [f[0], hash, f[1], f[2]]
    );
    await ins(
      `INSERT INTO farmer_profiles (user_id,farm_name,village,district,state,pincode,latitude,longitude,about,is_organic,rating_avg,rating_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,4.6,18) RETURNING id`,
      [u.id, f[3], f[4], f[5], f[6], f[7], f[8], f[9], f[11], f[10]]
    );
    farmers.push({ id: u.id, city: f[5], state: f[6], lat: f[8], lng: f[9] });
  }

  const fpo1 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'fpo') RETURNING id`,
    ['nashik.fpo@krishidirect.demo', hash, 'Nashik Grape Growers FPO (DEMO)', '02532220001']
  );
  await ins(
    `INSERT INTO fpo_profiles (user_id,fpo_name,registration_no,district,state,member_count,latitude,longitude,about,rating_avg)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,4.8) RETURNING id`,
    [fpo1.id, 'Nashik Grape Growers Producer Company', 'U01100MH2018FPO001', 'Nashik', 'Maharashtra', 240, 19.9975, 73.7898, 'Collective of 240 grape and onion growers around Nashik.']
  );

  const fpo2 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'fpo') RETURNING id`,
    ['annapurna.fpo@krishidirect.demo', hash, 'Annapurna Women FPO (DEMO)', '07552220002']
  );
  await ins(
    `INSERT INTO fpo_profiles (user_id,fpo_name,registration_no,district,state,member_count,latitude,longitude,about,rating_avg)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,4.7) RETURNING id`,
    [fpo2.id, 'Annapurna Mahila Farmer Producer Company', 'U01100MP2019FPO014', 'Hoshangabad', 'Madhya Pradesh', 180, 22.7536, 77.7274, 'Women-led FPO for wheat, pulses and leafy greens.']
  );

  const consumers = [];
  for (const c of [
    ['priya.mehta@krishidirect.demo', 'Priya Mehta', '9871100101', 'Pune'],
    ['rahul.singh@krishidirect.demo', 'Rahul Singh', '9871100102', 'Delhi'],
    ['aisha.khan@krishidirect.demo', 'Aisha Khan', '9871100103', 'Hyderabad'],
  ]) {
    const u = await ins(
      `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'consumer') RETURNING id`,
      [c[0], hash, c[1], c[2]]
    );
    await query(`INSERT INTO consumer_profiles (user_id, preferred_city, household_size) VALUES ($1,$2,4)`, [u.id, c[3]]);
    consumers.push({ id: u.id, city: c[3] });
  }

  const buyer1 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'bulk_buyer') RETURNING id`,
    ['hotel.sahyadri@krishidirect.demo', hash, 'Sahyadri Hospitality (DEMO)', '02024440001']
  );
  await query(
    `INSERT INTO buyer_profiles (user_id, company_name, gstin, business_type, city, state)
     VALUES ($1,'Sahyadri Hospitality Pvt Ltd','27AABCU9603R1ZM','hotel','Pune','Maharashtra')`,
    [buyer1.id]
  );
  const buyer2 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'bulk_buyer') RETURNING id`,
    ['freshmart.buyer@krishidirect.demo', hash, 'FreshMart Retail (DEMO)', '02224440002']
  );
  await query(
    `INSERT INTO buyer_profiles (user_id, company_name, gstin, business_type, city, state)
     VALUES ($1,'FreshMart Retail India','27AAACF3842L1ZR','retail','Mumbai','Maharashtra')`,
    [buyer2.id]
  );

  const d1 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'delivery') RETURNING id`,
    ['imran.driver@krishidirect.demo', hash, 'Imran Shaikh (DEMO)', '9890012121']
  );
  await query(
    `INSERT INTO delivery_partners (user_id, vehicle_type, vehicle_capacity_kg, current_lat, current_lng)
     VALUES ($1,'pickup',800,18.5204,73.8567)`,
    [d1.id]
  );
  const d2 = await ins(
    `INSERT INTO users (email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'delivery') RETURNING id`,
    ['kavita.rider@krishidirect.demo', hash, 'Kavita More (DEMO)', '9890012122']
  );
  await query(
    `INSERT INTO delivery_partners (user_id, vehicle_type, vehicle_capacity_kg, current_lat, current_lng)
     VALUES ($1,'mini-truck',1500,19.076,72.8777)`,
    [d2.id]
  );

  const cats = {};
  for (const [slug, name, description] of [
    ['vegetables', 'Vegetables', 'Seasonal Indian vegetables'],
    ['fruits', 'Fruits', 'Farm-fresh fruits'],
    ['grains', 'Grains & Pulses', 'Staples from FPOs and farms'],
  ]) {
    const row = await ins(
      `INSERT INTO categories (slug,name,description) VALUES ($1,$2,$3) RETURNING id`,
      [slug, name, description]
    );
    cats[slug] = row.id;
  }

  const products = [
    { seller: farmers[0].id, cat: 'vegetables', name: 'Nashik Tomato', desc: 'Firm hybrid tomatoes harvested this week from Niphad.', farmer: 30, city: 'Nashik', state: 'Maharashtra', lat: 20.08, lng: 74.11, harvest: daysAgo(2), organic: true, qty: 850, img: 'https://images.unsplash.com/photo-1546470427-227c7369a62f?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[0].id, cat: 'vegetables', name: 'Red Onion', desc: 'Export-grade Lasalgaon onions.', farmer: 22, city: 'Nashik', state: 'Maharashtra', lat: 20.14, lng: 74.23, harvest: daysAgo(5), organic: false, qty: 2200, img: 'https://images.unsplash.com/photo-1508747703725-719777637510?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[1].id, cat: 'vegetables', name: 'Potato', desc: 'Cool-stored table potatoes from Punjab.', farmer: 18, city: 'Patiala', state: 'Punjab', lat: 30.34, lng: 76.38, harvest: daysAgo(8), organic: false, qty: 3000, img: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[1].id, cat: 'grains', name: 'Sharbati Wheat', desc: 'Stone-ground friendly Sharbati wheat.', farmer: 28, city: 'Patiala', state: 'Punjab', lat: 30.34, lng: 76.38, harvest: daysAgo(40), organic: true, qty: 5000, img: 'https://images.unsplash.com/photo-1574323346685-ab8d8c2d0c2f?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[2].id, cat: 'fruits', name: 'Banganapalli Mango', desc: 'Sweet Andhra mangoes, fibre-less flesh.', farmer: 85, city: 'Anantapur', state: 'Andhra Pradesh', lat: 14.68, lng: 77.6, harvest: daysAgo(1), organic: false, qty: 600, img: 'https://images.unsplash.com/photo-1553279768-865429fa0078?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[2].id, cat: 'fruits', name: 'Bhagwa Pomegranate', desc: 'Deep-red arils, high juice recovery.', farmer: 95, city: 'Anantapur', state: 'Andhra Pradesh', lat: 14.68, lng: 77.6, harvest: daysAgo(3), organic: true, qty: 400, img: 'https://images.unsplash.com/photo-1615485925763-867862891c92?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[3].id, cat: 'vegetables', name: 'Spinach (Palak)', desc: 'Same-morning harvest leafy greens.', farmer: 20, city: 'Kota', state: 'Rajasthan', lat: 25.21, lng: 75.86, harvest: daysAgo(0), organic: true, qty: 180, img: 'https://images.unsplash.com/photo-1576045057995-568f588f82fb?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[3].id, cat: 'vegetables', name: 'Garlic', desc: 'Pungent Hadoti garlic bulbs.', farmer: 140, city: 'Kota', state: 'Rajasthan', lat: 25.21, lng: 75.86, harvest: daysAgo(12), organic: false, qty: 320, img: 'https://images.unsplash.com/photo-1615478503562-ec2d8aa0e24e?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[4].id, cat: 'fruits', name: 'Hill Strawberry', desc: 'Mahabaleshwar-belt strawberries.', farmer: 180, city: 'Satara', state: 'Maharashtra', lat: 17.92, lng: 73.89, harvest: daysAgo(1), organic: true, qty: 90, img: 'https://images.unsplash.com/photo-1464965911861-746a04b4bca6?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[4].id, cat: 'vegetables', name: 'English Cucumber', desc: 'Greenhouse cucumbers for hotels.', farmer: 24, city: 'Satara', state: 'Maharashtra', lat: 17.92, lng: 73.89, harvest: daysAgo(1), organic: false, qty: 500, img: 'https://images.unsplash.com/photo-1449300079323-02e209d9d3a6?auto=format&fit=crop&w=900&q=60' },
    { seller: fpo1.id, cat: 'fruits', name: 'Thompson Seedless Grapes', desc: 'FPO-graded table grapes from Nashik.', farmer: 70, city: 'Nashik', state: 'Maharashtra', lat: 19.99, lng: 73.78, harvest: daysAgo(2), organic: false, qty: 1500, img: 'https://images.unsplash.com/photo-1537640538966-79f369143f8f?auto=format&fit=crop&w=900&q=60' },
    { seller: fpo2.id, cat: 'grains', name: 'Masoor Dal', desc: 'Cleaned red lentils from Narmada belt.', farmer: 92, city: 'Hoshangabad', state: 'Madhya Pradesh', lat: 22.75, lng: 77.72, harvest: daysAgo(20), organic: true, qty: 1800, img: 'https://images.unsplash.com/photo-1596797038530-2c107229654b?auto=format&fit=crop&w=900&q=60' },
    { seller: fpo2.id, cat: 'grains', name: 'Sona Masoori Rice', desc: 'Lightweight rice preferred in South kitchens.', farmer: 48, city: 'Hoshangabad', state: 'Madhya Pradesh', lat: 22.75, lng: 77.72, harvest: daysAgo(25), organic: false, qty: 4000, img: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=900&q=60' },
    { seller: farmers[0].id, cat: 'fruits', name: 'Robusta Banana', desc: 'Farm-ripened bunches, no carbide.', farmer: 32, city: 'Nashik', state: 'Maharashtra', lat: 20.08, lng: 74.11, harvest: daysAgo(2), organic: false, qty: 700, img: 'https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?auto=format&fit=crop&w=900&q=60' },
  ];

  const createdProducts = [];
  for (const p of products) {
    const logistics = 4;
    const platform = 2;
    const row = await ins(
      `INSERT INTO products (seller_user_id,category_id,name,description,unit,farmer_price_per_unit,logistics_fee_per_unit,platform_fee_per_unit,consumer_price_per_unit,harvest_date,freshness_days,is_organic,origin_city,origin_state,latitude,longitude,rating_avg,rating_count)
       VALUES ($1,$2,$3,$4,'kg',$5,$6,$7,$8,$9,7,$10,$11,$12,$13,$14,4.5,12) RETURNING id`,
      [p.seller, cats[p.cat], p.name, p.desc, p.farmer, logistics, platform, p.farmer + logistics + platform, p.harvest, p.organic, p.city, p.state, p.lat, p.lng]
    );
    await query(`INSERT INTO inventory (product_id, quantity_available, reorder_level) VALUES ($1,$2,50)`, [row.id, p.qty]);
    await query(`INSERT INTO product_images (product_id, image_url, sort_order) VALUES ($1,$2,0)`, [row.id, p.img]);
    createdProducts.push({ id: row.id, name: p.name, seller: p.seller, price: p.farmer + 6 });
  }

  const addrPriya = await ins(
    `INSERT INTO addresses (user_id,label,line1,city,state,pincode,latitude,longitude,is_default)
     VALUES ($1,'Home','12 Lane 4, Kothrud','Pune','Maharashtra','411038',18.5074,73.8077,TRUE) RETURNING id`,
    [consumers[0].id]
  );
  await query(
    `INSERT INTO addresses (user_id,label,line1,city,state,pincode,latitude,longitude,is_default)
     VALUES ($1,'Home','A-41, Saket','New Delhi','Delhi','110017',28.5245,77.2066,TRUE)`,
    [consumers[1].id]
  );

  const tomato = createdProducts.find((p) => p.name.includes('Tomato'));
  const onion = createdProducts.find((p) => p.name.includes('Onion'));
  const order = await ins(
    `INSERT INTO orders (order_number,buyer_user_id,address_id,status,subtotal,delivery_fee,platform_fee,total,estimated_delivery,paid_at)
     VALUES ('KD-20260820-1001',$1,$2,'delivered',144,16,8,144,NOW(),NOW()) RETURNING id`,
    [consumers[0].id, addrPriya.id]
  );
  await query(
    `INSERT INTO order_items (order_id,product_id,seller_user_id,product_name,quantity,farmer_unit_price,logistics_unit_fee,platform_unit_fee,unit_price,line_total)
     VALUES ($1,$2,$3,'Nashik Tomato',3,30,4,2,36,108)`,
    [order.id, tomato.id, tomato.seller]
  );
  await query(
    `INSERT INTO order_items (order_id,product_id,seller_user_id,product_name,quantity,farmer_unit_price,logistics_unit_fee,platform_unit_fee,unit_price,line_total)
     VALUES ($1,$2,$3,'Red Onion',1.5,22,4,2,28,42)`,
    [order.id, onion.id, onion.seller]
  );
  await query(
    `INSERT INTO payments (order_id,provider,status,amount,currency) VALUES ($1,'demo_test','succeeded',144,'inr')`,
    [order.id]
  );
  await query(
    `INSERT INTO farmer_payouts (farmer_user_id,order_id,amount,status,paid_at) VALUES ($1,$2,90,'paid',NOW())`,
    [tomato.seller, order.id]
  );
  await query(
    `INSERT INTO delivery_orders (order_id,pickup_lat,pickup_lng,drop_lat,drop_lng,distance_km,status,delivered_at)
     VALUES ($1,20.08,74.11,18.5074,73.8077,168,'delivered',NOW())`,
    [order.id]
  );

  await query(
    `INSERT INTO reviews (product_id,user_id,rating,comment) VALUES ($1,$2,5,'Tomatoes arrived firm. Fair price compared to local sabzi mandi.')`,
    [tomato.id, consumers[0].id]
  );
  await query(
    `INSERT INTO reviews (product_id,user_id,rating,comment) VALUES ($1,$2,4,'Onions were pungent and well packed.')`,
    [onion.id, consumers[0].id]
  );

  const names = ['Tomato', 'Onion', 'Potato', 'Wheat', 'Mango', 'Grapes', 'Rice', 'Spinach'];
  const mandis = ['Lasalgaon', 'Azadpur', 'Kota', 'Pune Market Yard', 'Gaddiannaram'];
  for (const n of names) {
    for (let i = 6; i >= 0; i--) {
      const base = { Tomato: 32, Onion: 24, Potato: 20, Wheat: 29, Mango: 90, Grapes: 75, Rice: 52, Spinach: 22 }[n];
      const price = base + (i % 3) - 1;
      await query(
        `INSERT INTO market_prices (product_name, mandi, state, price_per_kg, recorded_on)
         VALUES ($1,$2,$3,$4,$5)`,
        [n, mandis[i % mandis.length], 'India', price, daysAgo(i)]
      );
    }
  }

  await query(
    `INSERT INTO bulk_requests (buyer_user_id, product_name, quantity_kg, target_price, city, status, notes)
     VALUES ($1,'Tomato',2000,32,'Pune','open','Weekly hotel kitchen requirement')`,
    [buyer1.id]
  );

  await query(
    `INSERT INTO notifications (user_id,title,body,link) VALUES ($1,'Welcome to KrishiDirect (DEMO)','This is a development account. Password: Demo@123','/farmer-dashboard.html')`,
    [farmers[0].id]
  );
  await query(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, meta) VALUES ($1,'seed','system',NULL,'demo dataset')`,
    [admin.id]
  );
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

if (require.main === module) {
  (async () => {
    const { initDb } = require('../config/db');
    await initDb();
    await ensureSeeded();
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { ensureSeeded, applySchema };
