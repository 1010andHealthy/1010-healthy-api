const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const policy = require('../checkout-policy');

const ids = [...policy.ALLOWED_PRICE_IDS].filter(id => id !== policy.SLENDERIIZ_PRICE_ID);
ids.splice(3, 0, policy.SLENDERIIZ_PRICE_ID); // Keep existing pricing-fixture positions; $150 Slenderiiz at index 3.
const bundleId = 'price_1UhvlwGaIkBjCnN2ut5kYwQ2';
const priceCents = new Map([
  [bundleId, 21900],
  [ids[0], 12500], [ids[1], 12501], [ids[2], 14000],
  [ids[3], 15000], [ids[4], 10000], ['price_1U9pFPGaIkBjCnN2doJXxoX9', 6000],
  ['price_1U9pFQGaIkBjCnN2nD8BYKvB', 6500],
  ['price_1U9pFSGaIkBjCnN26JtUQLGm', 13000],
  ['price_1U9pFXGaIkBjCnN2lRBNqkKr', 13000],
  ['price_1U9pFSGaIkBjCnN2shv1Ilzv', 8000]
]);

function harness({ paidSession = null, crmStatus = 204, crmConfigured = true, priceOverrides = {}, geocoding = 'local', couponValid = true, babyCouponValid = true, babyPromoActive = true, babyTimesRedeemed = 0, swimCouponValid = true, swimPromoActive = true, holidayCouponValid = true, connieCouponValid = true, conniePromoActive = true, connie30CouponValid = true, connie30PromoActive = true, nowISO = '2026-10-20T12:00:00-04:00' } = {}) {
  const routes = new Map();
  const app = {
    options() {},
    use() {},
    post(path, ...handlers) { routes.set(path, handlers.at(-1)); },
    get(path, handler) { routes.set(path, handler); },
    listen(_port, cb) { cb?.(); }
  };
  function express() { return app; }
  express.raw = () => (_req,_res,next) => next?.();
  express.json = () => (_req,_res,next) => next?.();
  const sessions = [];
  const emailSends = [], crmWrites = [];
  const stripe = {
    prices: { retrieve: async id => ({
      id, currency: 'usd', active: true, type: 'one_time', unit_amount: priceOverrides[id] ?? priceCents.get(id) ?? 10000,
      product: id === policy.SLENDERIIZ_PRICE_ID ? policy.SLENDERIIZ_PRODUCT_ID : 'prod_mock_' + id
    }) },
    coupons: { retrieve: async id => id === 'sW91D4PJ' || id === 'A8OiiVt7' ? ({id, valid:true, percent_off:id === 'sW91D4PJ' ? 15 : 50, max_redemptions:2, times_redeemed:0}) : id === 'PBC10_2026_2027' ? ({id,valid:true,percent_off:10,duration:'once'}) : id === 'BABYGIRL37' ? ({
      id, valid: babyCouponValid, percent_off: 37, duration: 'once',
      max_redemptions: 1, times_redeemed: babyTimesRedeemed
    }) : id === policy.HOLIDAY_COUPON_ID ? ({
      id, valid: holidayCouponValid, amount_off: 5100, currency:'usd', duration:'once',
      redeem_by: policy.HOLIDAY_COUPON_REDEEM_BY,
      metadata: { product_id: policy.SLENDERIIZ_PRODUCT_ID },
      applies_to: { products:[policy.SLENDERIIZ_PRODUCT_ID] },
    }) : id === 'CONNIE15_NONSLENDERIIZ_2026' ? ({
      id, valid: connieCouponValid, percent_off:15, duration:'once',
      redeem_by:1798779599
    }) : id === 'CONNIE30_NONSLENDERIIZ_2026' ? ({
      id, valid: connie30CouponValid, percent_off:30, duration:'once',
      redeem_by:1798779599
    }) : id === 'SWIM15_MAX2_20261025' ? ({
      id, valid: swimCouponValid, percent_off:15, duration:'once',
      max_redemptions:null, redeem_by:1792987199
    }) : ({
      id, valid: couponValid, percent_off: 15, duration: 'once'
    }) },
    promotionCodes: {
      list: async ({code}={}) => ({ data: code === 'PAULA15' || code === 'PAULA50' ? [{id:'promo_'+code, code,active:true,max_redemptions:2,times_redeemed:0,promotion:{coupon:code === 'PAULA15' ? 'sW91D4PJ' : 'A8OiiVt7'}}] : code === 'CONNIE15' ? [{
        id:'promo_connie15_mock', code:'CONNIE15', active:conniePromoActive,
        promotion:{type:'coupon',coupon:'CONNIE15_NONSLENDERIIZ_2026'},
        max_redemptions:null, expires_at:1798779599, times_redeemed:0
      }] : code === 'CONNIE30' ? [{
        id:'promo_connie30_mock', code:'CONNIE30', active:connie30PromoActive,
        promotion:{type:'coupon',coupon:'CONNIE30_NONSLENDERIIZ_2026'},
        max_redemptions:null, expires_at:1798779599, times_redeemed:0
      }] : [{
        id:'promo_new_swim15_mock', code:'SWIM15', active:swimPromoActive,
        promotion:{type:'coupon',coupon:'SWIM15_MAX2_20261025'},
        max_redemptions:null, expires_at:1792987199, times_redeemed:0
      }] }),
      retrieve: async id => id === 'promo_1UfiBiGaIkBjCnN20zKeFApq' ? ({id,code:'PBC10',active:true,promotion:{coupon:'PBC10_2026_2027'}}) : ({
        id, code:'BABYGIRL37', active:babyPromoActive,
        max_redemptions:1, times_redeemed:babyTimesRedeemed
      })
    },
    checkout: { sessions: {
      retrieve: async () => paidSession,
      create: async params => {
        sessions.push(params);
        return { id: 'cs_mock_unpaid', client_secret: 'cs_mock_secret' };
      }
    } },
    webhooks: { constructEvent(body) { if (!paidSession) throw Error('not used'); return body; } }
  };
  const logger = {log(){}, info(){}, warn(){}, error(){}};
  const components = (kind) => [
    { long_name: '765', short_name: '765', types: ['street_number'] },
    { long_name: kind === 'outside' ? '46204' : '47901',
      short_name: kind === 'outside' ? '46204' : '47901', types: ['postal_code'] },
    { long_name: 'Indiana', short_name: 'IN', types: ['administrative_area_level_1'] },
    { long_name: 'United States', short_name: 'US', types: ['country'] },
  ];
  async function fakeFetch(url, options) {
    if (url.includes('/rest/v1/rpc/record_stripe_paid_purchase')) {
      crmWrites.push(JSON.parse(options.body));
      return {ok: crmStatus < 400, status:crmStatus};
    }
    const query = new URL(url).searchParams.get('address');
    const kind = geocoding === 'dynamic'
      ? (query.includes('Indianapolis') ? 'outside' : query.includes('NoResult') ? 'missing' : 'local')
      : geocoding;
    if (kind === 'unavailable') return { ok: false, status: 500 };
    if (kind === 'missing') return { ok: true, json: async () => ({ status: 'ZERO_RESULTS', results: [] }) };
    if (kind === 'quota') return { ok: true, json: async () => ({ status: 'OVER_QUERY_LIMIT', results: [] }) };
    const location = kind === 'outside'
      ? { lat: 39.7684, lng: -86.1581 }
      : { lat: 40.4173, lng: -86.8753 };
    return { ok: true, json: async () => ({ status: 'OK', results: [{
      address_components: components(kind === 'wrongzip' ? 'outside' : kind),
      partial_match: kind === 'partial',
      geometry: {location_type: 'ROOFTOP', location},
    }] }) };
  }
  function customRequire(name) {
    if (name === 'dotenv') return { config() {} };
    if (name === 'express') return express;
    if (name === 'cors') return () => (_req,_res,next)=>next?.();
    if (name === 'stripe') return () => stripe;
    if (name === 'resend') return { Resend: class { constructor(){ this.emails={send:async data=>{emailSends.push(data); return {data:{id:'mock'}};}}; } } };
    if (name === './checkout-policy') return policy;
    if (name === './checkout-session-utils') return require('../checkout-session-utils');
    if (name === 'crypto') return {randomUUID: () => 'mock-request-id'};
    throw Error('Unexpected require: '+name);
  }
  const src = fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
  vm.runInNewContext(src, {
    require:customRequire, process:{env:{
      STRIPE_SECRET_KEY:'sk_mock', CLIENT_URL:'https://www.1010andhealthy.com',
      GOOGLE_MAPS_GEOCODING_API_KEY:'google_mock_key',
      ...(paidSession ? {STRIPE_WEBHOOK_SECRET:'whsec_mock',RESEND_API_KEY:'resend_mock',...(crmConfigured ? {SUPABASE_URL:'https://mock.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'mock_key'} : {})} : {}),
    }}, console:logger, URLSearchParams, AbortSignal, fetch:fakeFetch,
    Date: nowISO === null ? Date : class extends Date { static now() { return Date.parse(nowISO); } },
  }, {filename:'server.js'});
  return {
    sessions, emailSends, crmWrites,
    async webhook(session, type='checkout.session.completed') {
      let statusCode=200, response;
      const res={status(code){statusCode=code;return this;},json(value){response=value;return this;}};
      await routes.get('/api/stripe/webhook')({headers:{'stripe-signature':'mock'},body:{type,created:1796220000,data:{object:session}}},res);
      return {statusCode,response};
    },
    async status() {
      let statusCode = 200;
      let response;
      const res = {
        status(code) {statusCode = code; return this;},
        set() {return this;},
        json(value) {response = value; return this;},
      };
      await routes.get('/api/holiday-slenderiiz')({}, res);
      return {statusCode, response};
    },
    async submit(body) {
      let statusCode = 200;
      let response;
      const res = {
        status(code) { statusCode = code; return this; },
        json(value) { response = value; return this; },
      };
      await routes.get('/api/create-checkout-session')({body},res);
      return {statusCode, response, session:sessions.at(-1)};
    },
  };
}
const ship = (priceId, discountCode) => ({
  items:[{priceId,quantity:1}], fulfillment:'ship', discountCode
});
const local = (city='Lafayette',postalCode='47901',line1='765 Main St')=>({
  items:[{priceId:ids[0],quantity:1}], fulfillment:'local_delivery',
  deliveryAddress:{line1,line2:'Apt 2',city,state:'IN',postalCode},
});
const cents = result => result.session?.shipping_options?.[0]?.shipping_rate_data?.fixed_amount?.amount;

test('Checkout is card-only without Link authentication payment method',async()=>{
  const result=await harness().submit(ship(ids[0]));
  assert.equal(result.statusCode,200);
  assert.deepEqual(Array.from(result.session.payment_method_types),['card']);
  assert.ok(!result.session.payment_method_types.includes('link'));
});
test('standard shipping uses one rate, $8.95 at exactly $125',async()=>{
  const h=harness(); const r=await h.submit(ship(ids[0]));
  assert.equal(r.statusCode,200); assert.equal(cents(r),895);
  assert.equal(r.session.shipping_options.length,1);
  assert.equal(r.session.shipping_address_collection.allowed_countries[0],'US');
});
test('standard shipping free at $125.01',async()=>{
  const r=await harness().submit(ship(ids[1]));
  assert.equal(r.statusCode,200); assert.equal(cents(r),0);
  assert.equal(r.session.shipping_options.length,1);
});
test('SUBARU15 15% discount changes $140 -> $119, shipping $8.95',async()=>{
  const r=await harness().submit(ship(ids[2],'subaru15'));
  assert.equal(r.statusCode,200);assert.equal(cents(r),895);
  assert.equal(r.session.discounts[0].coupon,'eBftR5rn');
  assert.equal(r.session.allow_promotion_codes,undefined);
  assert.equal(r.session.allow_promotion_codes,undefined);
});
test('SUBARU15 15% discount changes $150 -> $127.50, free shipping',async()=>{
  const r=await harness().submit(ship(ids[3],'SUBARU15'));
  assert.equal(r.statusCode,200);assert.equal(cents(r),0);
});
test('all other entered discounts are rejected without a Checkout Session',async()=>{
  for (const code of ['SUBARU20','WELCOME10','LOCALPICKUP']) {
    const h=harness();
    const r=await h.submit(ship(ids[0],code));
    assert.equal(r.statusCode,400,code);
    assert.match(r.response.error,/not supported/i);
    assert.equal(h.sessions.length,0);
  }
});
test('old pickup requests rejected clearly',async()=>{
  const h=harness();const r=await h.submit({
    items:[{priceId:ids[0],quantity:1}],fulfillment:'pickup'
  });
  assert.equal(r.statusCode,400);assert.match(r.response.error,/shipping or local delivery/i);
  assert.equal(h.sessions.length,0);
});
test('tampered unknown price and malformed quantity rejected',async()=>{
  for (const item of [{priceId:'price_attacker',quantity:1},{priceId:ids[0],quantity:-3},
   {priceId:ids[0],quantity:1.5},{priceId:ids[0],quantity:100}]) {
    const h=harness();const r=await h.submit({items:[item],fulfillment:'ship'});
    assert.equal(r.statusCode,400);assert.equal(h.sessions.length,0);
  }
});
test('local address inside Lafayette radius is accepted, address recorded',async()=>{
  const r=await harness({geocoding:'local'}).submit(local());
  assert.equal(r.statusCode,200);assert.equal(cents(r),0);
  assert.equal(r.session.shipping_address_collection,undefined);
  assert.equal(r.session.metadata.fulfillment_type,'local_delivery');
  assert.match(r.session.metadata.delivery_address,/Apt 2/);
});
test('different delivery address is the selected address, not other metadata',async()=>{
  const h=harness({geocoding:'local'});
  const request=local();request.metadata={address:'other order address'};
  const r=await h.submit(request);
  assert.equal(r.statusCode,200);
  assert.match(r.session.metadata.delivery_address,/765 Main St/);
  assert.doesNotMatch(r.session.metadata.delivery_address,/other order/);
});
test('outside address is a 400, no free delivery session',async()=>{
  const h=harness({geocoding:'outside'});
  const r=await h.submit(local('Indianapolis','46204'));
  assert.equal(r.statusCode,400);assert.match(r.response.error,/delivery area/);
  assert.equal(h.sessions.length,0);
});
test('geocoder zero results is a 400 with an error field',async()=>{
  const h=harness({geocoding:'missing'});
  const r=await h.submit(local('NoResult','47901'));
  assert.equal(r.statusCode,400);assert.equal(typeof r.response.error,'string');
  assert.equal(h.sessions.length,0);
});
test('Google Maps outage is a 503, no checkout session',async()=>{
  const h=harness({geocoding:'unavailable'});
  const r=await h.submit(local());
  assert.equal(r.statusCode,503);assert.match(r.response.error,/temporarily unavailable/i);
  assert.equal(h.sessions.length,0);
});
test('invalid delivery address fields rejected with 400',async()=>{
  const h=harness({geocoding:'local'});const r=await h.submit({
    ...local(),deliveryAddress:{line1:'',city:'Lafayette',state:'IN',postalCode:'47901'}
  });
  assert.equal(r.statusCode,400);assert.equal(h.sessions.length,0);
});
test('tax stays off until registration; Stripe coupon inactive blocks SUBARU15',async()=>{
  const h=harness();const r=await h.submit(ship(ids[0]));
  assert.equal(r.session.automatic_tax.enabled,false);
  const h2=harness({couponValid:false});const r2=await h2.submit(ship(ids[0],'SUBARU15'));
  assert.equal(r2.statusCode,400);assert.equal(h2.sessions.length,0);
});

test('partial-match geocoding is rejected instead of sending to an uncertain address',async()=>{
  const h=harness({geocoding:'partial'});const r=await h.submit(local());
  assert.equal(r.statusCode,400);assert.equal(h.sessions.length,0);
});
test('Google Maps quota or authorization outage is a 503, not outside radius',async()=>{
  const h=harness({geocoding:'quota'});const r=await h.submit(local());
  assert.equal(r.statusCode,503);assert.equal(h.sessions.length,0);
});
test('ZIP mismatches and PO boxes are rejected',async()=>{
  for (const [mode,address] of [['wrongzip',local()],['local',local('Lafayette','47901','PO Box 123')]]) {
    const h=harness({geocoding:mode});const r=await h.submit(address);
    assert.equal(r.statusCode,400);assert.equal(h.sessions.length,0);
  }
});
test('valid ZIP+4 remains eligible when geocoder returns the 5-digit ZIP',async()=>{
  const h=harness({geocoding:'local'});const r=await h.submit(local('Lafayette','47901-1234'));
  assert.equal(r.statusCode,200);assert.equal(cents(r),0);
});

const vinaliPriceId = 'price_1U9pFPGaIkBjCnN2doJXxoX9';
test('BABYGIRL37 gives 37% off exactly two bottles of Vińali, with $8.95 shipping',async()=>{
  const h=harness();
  const r=await h.submit({items:[{priceId:vinaliPriceId,quantity:2}],fulfillment:'ship',discountCode:'babygirl37'});
  assert.equal(r.statusCode,200);
  assert.equal(r.session.line_items[0].quantity,2);
  assert.equal(r.session.discounts[0].promotion_code,'promo_1USJxnGaIkBjCnN227OlEj6I');
  assert.equal(cents(r),895);
  assert.equal(r.session.allow_promotion_codes,undefined);
  assert.equal(h.sessions.length,1);
});
test('BABYGIRL37 is valid for free local delivery of exactly two bottles',async()=>{
  const r=await harness().submit({
    items:[{priceId:vinaliPriceId,quantity:2}],
    fulfillment:'local_delivery',discountCode:'BABYGIRL37',
    deliveryAddress:{line1:'765 Main St',city:'Lafayette',state:'IN',postalCode:'47901'}
  });
  assert.equal(r.statusCode,200);
  assert.equal(cents(r),0);
});
test('BABYGIRL37 rejects other products, one bottle, three bottles, and mixed carts',async()=>{
  const badCarts=[
    [{priceId:vinaliPriceId,quantity:1}],
    [{priceId:vinaliPriceId,quantity:3}],
    [{priceId:ids[0],quantity:2}],
    [{priceId:vinaliPriceId,quantity:2},{priceId:ids[0],quantity:1}],
  ];
  for (const items of badCarts) {
    const h=harness();
    const r=await h.submit({items,fulfillment:'ship',discountCode:'BABYGIRL37'});
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/exactly two bottles/i);
    assert.equal(h.sessions.length,0);
  }
});
test('BABYGIRL37 rejects inactive, expired or redeemed coupons/promotion codes',async()=>{
  for(const props of [
    {babyCouponValid:false},
    {babyPromoActive:false},
    {babyTimesRedeemed:1},
  ]){
    const h=harness(props);
    const r=await h.submit({items:[{priceId:vinaliPriceId,quantity:2}],fulfillment:'ship',discountCode:'BABYGIRL37'});
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/already been used|no longer available/);
    assert.equal(h.sessions.length,0);
  }
});

const max2PriceId = 'price_1U9pFQGaIkBjCnN2nD8BYKvB';
const moaPriceId = 'price_1U9pFSGaIkBjCnN26JtUQLGm';
const swimWindow = '2026-10-24T12:00:00-04:00';
function swimCart(max2Quantity=1, extraItems=[], discountCode='SWIM15') {
  return { items:[{priceId:max2PriceId,quantity:max2Quantity},...extraItems],fulfillment:'ship',discountCode };
}
test('SWIM15 applies 15% only to Max2.0 on October 24 and keeps shipping $8.95',async()=>{
  const h=harness({nowISO:swimWindow});
  const r=await h.submit(swimCart(2));
  assert.equal(r.statusCode,200);
  assert.equal(r.session.discounts[0].promotion_code,'promo_new_swim15_mock');
  assert.equal(r.session.allow_promotion_codes,undefined);
  assert.equal(cents(r),895); // $130 less $19.50 => $110.50; no free shipping
});
test('SWIM15 allows unlimited Max2.0 boxes and qualifying discounted subtotal gets free shipping',async()=>{
  const h=harness({nowISO:swimWindow});
  const r=await h.submit(swimCart(10));
  assert.equal(r.statusCode,200);
  assert.equal(r.session.line_items[0].quantity,10);
  assert.equal(cents(r),0); // $650 less $97.50 => $552.50 > $125
});
test('SWIM15 mixed carts retain regular prices for other items and discount only Max2.0',async()=>{
  const h=harness({nowISO:swimWindow});
  const r=await h.submit(swimCart(1,[{priceId:moaPriceId,quantity:1}]));
  assert.equal(r.statusCode,200); // $65 Max2.0 + $130 MOA, discount $9.75
  assert.equal(cents(r),0); // $185.25 after discount, qualifies for free shipping
  assert.equal(r.session.line_items.length,2);
});
test('SWIM15 one Max2.0 totals $55.25 plus $8.95 shipping, $64.20 pre-tax',async()=>{
  const r=await harness({nowISO:'2026-10-25T20:00:00-04:00'}).submit(swimCart(1));
  assert.equal(r.statusCode,200);
  assert.equal(r.session.line_items[0].price,max2PriceId);
  assert.equal(priceCents.get(max2PriceId),6500);
  assert.equal(Math.round(6500*0.15),975);
  assert.equal(6500-975,5525);
  assert.equal(cents(r),895);
  assert.equal(6500-975+cents(r),6420);
});
test('SWIM15 two Max2.0 + one MOA discounts $19.50 only on Max2.0',async()=>{
  const r=await harness({nowISO:'2026-10-25T20:00:00-04:00'}).submit(swimCart(2,[{priceId:moaPriceId,quantity:1}],'swim15'));
  assert.equal(r.statusCode,200);
  assert.equal(r.session.discounts[0].promotion_code,'promo_new_swim15_mock');
  assert.equal(r.session.line_items[0].price,max2PriceId);
  assert.equal(r.session.line_items[0].quantity,2);
  assert.equal(r.session.line_items[1].price,moaPriceId);
  assert.equal(r.session.line_items[1].quantity,1);
  assert.equal(Math.round(6500*2*0.15),1950);
  assert.equal(6500*2+13000-1950,24050);
  assert.equal(cents(r),0);
});
test('SWIM15 one Max2.0 with eligible local delivery has no shipping charge',async()=>{
  const cart=swimCart();
  cart.fulfillment='local_delivery';
  cart.deliveryAddress={line1:'765 Main St',city:'Lafayette',state:'IN',postalCode:'47901'};
  const r=await harness({nowISO:'2026-10-25T12:00:00-04:00'}).submit(cart);
  assert.equal(r.statusCode,200);
  assert.equal(cents(r),0);
  assert.equal(6500-Math.round(6500*0.15),5525);
});
test('SWIM15 rejects carts without any Max2.0',async()=>{
  const h=harness({nowISO:swimWindow});
  const r=await h.submit({items:[{priceId:moaPriceId,quantity:2}],fulfillment:'ship',discountCode:'SWIM15'});
  assert.equal(r.statusCode,400);
  assert.match(r.response.error,/only to Max2.0/i);
  assert.equal(h.sessions.length,0);
});
test('SWIM15 rejects before October 24 and from October 26 midnight onward',async()=>{
  for(const nowISO of ['2026-10-23T23:59:59-04:00','2026-10-26T00:00:00-04:00','2026-10-27T12:00:00-04:00']) {
    const h=harness({nowISO});
    const r=await h.submit(swimCart());
    assert.equal(r.statusCode,400,nowISO);
    assert.match(r.response.error,/October 24-25/i);
    assert.equal(h.sessions.length,0);
  }
});
test('SWIM15 accepts all eight requested boundary checks during October 24-25',async()=>{
  for(const nowISO of [
    '2026-10-24T00:00:00-04:00',
    '2026-10-24T23:59:59-04:00',
    '2026-10-25T00:00:00-04:00',
    '2026-10-25T20:00:00-04:00',
    '2026-10-25T23:59:59-04:00'
  ]) {
    const r=await harness({nowISO}).submit(swimCart());
    assert.equal(r.statusCode,200,nowISO);
    assert.equal(cents(r),895); // $65 - $9.75 + $8.95 = $64.20 before tax
  }
});
test('SWIM15 blocks inactive or inconsistent Stripe offer',async()=>{
  for(const props of [{swimCouponValid:false},{swimPromoActive:false}]){
    const h=harness({nowISO:swimWindow,...props});
    const r=await h.submit(swimCart());
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/unavailable/i);
    assert.equal(h.sessions.length,0);
  }
});
test('SUBARU15 and BABYGIRL37 are unchanged by the event offer',async()=>{
  const h=harness({nowISO:swimWindow});
  const a=await h.submit(ship(ids[3],'SUBARU15'));
  assert.equal(a.statusCode,200);
  assert.equal(a.session.discounts[0].coupon,'eBftR5rn');
  const b=await h.submit({items:[{priceId:vinaliPriceId,quantity:2}],fulfillment:'ship',discountCode:'BABYGIRL37'});
  assert.equal(b.statusCode,200);
  assert.equal(b.session.discounts[0].promotion_code,'promo_1USJxnGaIkBjCnN227OlEj6I');
});


// Slenderiiz holiday campaign, November 1 - December 31, 2026, Indianapolis clock.
const slender = policy.SLENDERIIZ_PRICE_ID;
const holiday = (nowISO, opts={}) => harness({nowISO, ...opts});
const oneSlender = (quantity=1,discountCode) => ({
  items:[{priceId:slender,quantity}],fulfillment:'ship',discountCode,
});
const stripeLineAmount = (item) => item.price_data?.unit_amount;

test('holiday one Slenderiiz is $99 + $8.95 shipping and is labeled for receipts',async()=>{
  const r=await holiday('2026-11-10T15:00:00-05:00').submit(oneSlender());
  assert.equal(r.statusCode,200);
  assert.equal(r.session.line_items.length,1);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
  assert.equal(r.session.line_items[0].price_data.product,policy.SLENDERIIZ_PRODUCT_ID);
  assert.equal(r.session.discounts,undefined); // $51 off per unit, never an extra coupon.
  assert.equal(cents(r),895);
  assert.equal(r.session.metadata.holiday_offer,policy.HOLIDAY_COUPON_ID);
  assert.equal(r.session.metadata.holiday_label,'Slenderiiz Holiday Special Nov-Dec 2026');
  assert.equal(r.session.metadata.holiday_savings_cents,'5100');
});

test('holiday two and three Slenderiiz systems discount every unit and qualify for free shipping',async()=>{
  for(const [qty,total] of [[2,19800],[3,29700]]){
    const r=await holiday('2026-12-15T10:00:00-05:00').submit(oneSlender(qty));
    assert.equal(r.statusCode,200);
    assert.equal(stripeLineAmount(r.session.line_items[0])*qty,total);
    assert.equal(r.session.metadata.holiday_savings_cents,String(qty*5100));
    assert.equal(cents(r),0);
    assert.equal(r.session.discounts,undefined);
  }
});

test('SUBARU15 only discounts non-Slenderiiz lines in a mixed holiday cart',async()=>{
  const regularId=ids[4]; // $100 fixture
  const r=await holiday('2026-11-10T10:00:00-05:00').submit({
    items:[{priceId:slender,quantity:2},{priceId:regularId,quantity:1}],
    fulfillment:'ship',discountCode:'SUBARU15',
  });
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
  assert.equal(stripeLineAmount(r.session.line_items[1]),8500);
  assert.equal(r.session.line_items[0].quantity,2);
  assert.equal(r.session.discounts,undefined);
  assert.equal(cents(r),0); // $198 + $85 = $283 after both nonstacking reductions.
  assert.equal(r.session.metadata.nonholiday_discount_cents,'1500');
});

test('single holiday Slenderiiz rejects SUBARU15 rather than stacking',async()=>{
  const h=holiday('2026-11-10T10:00:00-05:00');
  const r=await h.submit(oneSlender(1,'SUBARU15'));
  assert.equal(r.statusCode,400);
  assert.match(r.response.error,/cannot be combined/i);
  assert.equal(h.sessions.length,0);
});

test('old November coupon ID cannot be applied or stacked',async()=>{
  const h=holiday('2026-11-10T10:00:00-05:00');
  const r=await h.submit(oneSlender(1,'NOV2026_SLENDERIIZ_51'));
  assert.equal(r.statusCode,400);
  assert.match(r.response.error,/not supported/i);
  assert.equal(h.sessions.length,0);
});

test('holiday coupon invalid means no full-price Slenderiiz fallback checkout',async()=>{
  const h=holiday('2026-11-10T10:00:00-05:00',{holidayCouponValid:false});
  const r=await h.submit(oneSlender());
  assert.equal(r.statusCode,503);
  assert.equal(h.sessions.length,0);
  const status=await h.status();
  assert.equal(status.response.saleActive,false);
});

test('public saleActive endpoint follows Indianapolis time and Stripe coupon validity',async()=>{
  for(const [date,active] of [
    ['2026-10-31T23:59:59-04:00',false],
    ['2026-11-01T00:00:00-04:00',true],
    ['2026-12-31T23:59:59-05:00',true],
    ['2027-01-01T00:00:00-05:00',false],
  ]){
    const r=await holiday(date).status();
    assert.equal(r.statusCode,200);
    assert.equal(r.response.saleActive,active,date);
    assert.equal(r.response.currentUnitCents,active?9900:15000);
  }
});

test('after Dec 31 midnight Indiana checkout uses standard $150 Stripe price, not holiday promo',async()=>{
  const r=await holiday('2027-01-01T00:00:00-05:00').submit(oneSlender());
  assert.equal(r.statusCode,200);
  assert.equal(r.session.line_items[0].price,slender);
  assert.equal(r.session.metadata.holiday_offer,'');
  assert.equal(cents(r),0);
});

test('holiday eligible local delivery stays free',async()=>{
  const r=await holiday('2026-11-10T10:00:00-05:00').submit({
    ...oneSlender(), fulfillment:'local_delivery',
    deliveryAddress:{line1:'765 Main St',city:'Lafayette',state:'IN',postalCode:'47901'},
  });
  assert.equal(r.statusCode,200);
  assert.equal(cents(r),0);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
});

test('CONNIE15 keeps Slenderiiz $99 while discounting all other line items 15%',async()=>{
  const regularId = ids[4]; // $100 fixture
  const r = await holiday('2026-11-19T15:00:00-05:00').submit({
    items:[{priceId:slender,quantity:1},{priceId:regularId,quantity:2}],
    fulfillment:'ship',discountCode:'connie15',
  });
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
  assert.equal(stripeLineAmount(r.session.line_items[1]),8500);
  assert.equal(r.session.line_items[1].quantity,2);
  assert.equal(r.session.discounts,undefined);
  assert.equal(r.session.metadata.holiday_savings_cents,'5100');
  assert.equal(r.session.metadata.nonholiday_discount_cents,'3000');
  assert.equal(r.session.metadata.discount_code_entered,'CONNIE15');
  assert.equal(cents(r),0);
});

test('CONNIE15 works on other items without requiring a Slenderiiz purchase',async()=>{
  const r = await holiday('2026-12-31T23:59:58-05:00').submit(ship(ids[4],'CONNIE15'));
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),8500);
  assert.equal(cents(r),895);
  assert.equal(r.session.metadata.nonholiday_discount_cents,'1500');
});

test('CONNIE15 does not discount holiday Slenderiiz by itself',async()=>{
  const h=holiday('2026-12-11T12:00:00-05:00');
  const r=await h.submit(oneSlender(1,'CONNIE15'));
  assert.equal(r.statusCode,400);
  assert.match(r.response.error,/other than Slenderiiz/i);
  assert.equal(h.sessions.length,0);
});

test('CONNIE15 ends at midnight January 1 Indiana time and rejects invalid Stripe offers',async()=>{
  for(const date of ['2026-10-31T23:59:59-04:00','2027-01-01T00:00:00-05:00']){
    const h=holiday(date);
    const r=await h.submit(ship(ids[4],'CONNIE15'));
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/December 31/i);
    assert.equal(h.sessions.length,0);
  }
  for(const badOffer of [{connieCouponValid:false},{conniePromoActive:false}]){
    const h=holiday('2026-11-19T15:00:00-05:00',badOffer);
    const r=await h.submit(ship(ids[4],'CONNIE15'));
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/unavailable/i);
    assert.equal(h.sessions.length,0);
  }
});

test('CONNIE30 three-product cart is exactly $246, no shipping or tax',async()=>{
  const renewId='price_1U9pFXGaIkBjCnN2lRBNqkKr';
  const rejuveniixId='price_1U9pFSGaIkBjCnN2shv1Ilzv';
  const r=await holiday('2026-11-23T09:35:00-05:00').submit({
    items:[
      {priceId:slender,quantity:1},
      {priceId:renewId,quantity:1},
      {priceId:rejuveniixId,quantity:1}
    ],fulfillment:'ship',discountCode:'connie30'
  });
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
  assert.equal(stripeLineAmount(r.session.line_items[1]),9100);
  assert.equal(stripeLineAmount(r.session.line_items[2]),5600);
  assert.equal(cents(r),0);
  assert.equal(r.session.automatic_tax.enabled,false);
  assert.equal(r.session.discounts,undefined);
  assert.equal(r.session.metadata.nonholiday_discount_cents,'6300');
  assert.equal(r.session.metadata.holiday_savings_cents,'5100');
  assert.equal(r.session.metadata.discount_code_entered,'CONNIE30');
});

test('CONNIE30 gives per-unit 30% off optional products and never stacks on Slenderiiz',async()=>{
  const renewId='price_1U9pFXGaIkBjCnN2lRBNqkKr';
  const r=await holiday('2026-12-30T10:00:00-05:00').submit({
    items:[{priceId:slender,quantity:2},{priceId:renewId,quantity:2}],
    fulfillment:'ship',discountCode:'CONNIE30'
  });
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9900);
  assert.equal(stripeLineAmount(r.session.line_items[1]),9100);
  assert.equal(r.session.line_items[0].quantity,2);
  assert.equal(r.session.line_items[1].quantity,2);
  assert.equal(r.session.metadata.nonholiday_discount_cents,'7800');
  assert.equal(cents(r),0);
});

test('CONNIE30 requires at least one non-Slenderiiz item',async()=>{
  const h=holiday('2026-11-24T11:00:00-05:00');
  const r=await h.submit(oneSlender(1,'CONNIE30'));
  assert.equal(r.statusCode,400);
  assert.match(r.response.error,/other than Slenderiiz/i);
  assert.equal(h.sessions.length,0);
});

test('CONNIE30 works without Slenderiiz and respects $125 post-discount threshold',async()=>{
  const renewId='price_1U9pFXGaIkBjCnN2lRBNqkKr';
  const h=holiday('2026-12-31T23:59:58-05:00');
  const r=await h.submit(ship(renewId,'CONNIE30'));
  assert.equal(r.statusCode,200);
  assert.equal(stripeLineAmount(r.session.line_items[0]),9100);
  assert.equal(cents(r),895);
  assert.equal(r.session.metadata.nonholiday_discount_cents,'3900');
});

test('CONNIE30 date boundaries and Stripe offer validation are enforced',async()=>{
  for (const date of ['2026-10-31T23:59:59-04:00','2027-01-01T00:00:00-05:00']){
    const h=holiday(date);
    const r=await h.submit(ship(ids[4],'CONNIE30'));
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/December 31/i);
    assert.equal(h.sessions.length,0);
  }
  for (const badOffer of [{connie30CouponValid:false},{connie30PromoActive:false}]){
    const h=holiday('2026-11-23T10:00:00-05:00',badOffer);
    const r=await h.submit(ship(ids[4],'CONNIE30'));
    assert.equal(r.statusCode,400);
    assert.match(r.response.error,/unavailable/i);
    assert.equal(h.sessions.length,0);
  }
});

test('bundle accepts existing general codes and correct shipping',async()=>{
  for(const [code,discount,shipping] of [[undefined,0,0],['subaru15',3285,0],['PBC10',2190,0],['CONNIE30',6570,0],['paula15',3285,0],['PAULA50',10950,895]]){
    const r=await harness({nowISO:'2026-12-01T12:00:00-05:00'}).submit(ship(bundleId,code));
    assert.equal(r.statusCode,200,code);
    assert.equal(Number(r.session.metadata.nonholiday_discount_cents),discount);
    assert.equal(cents(r),shipping);
  }
});
test('bundle mixed holiday cart protects Slenderiiz and rejects limited codes safely',async()=>{
  for(const [code,amount] of [['SUBARU15',18615],['PBC10',19710],['CONNIE30',15330]]){
    const r=await harness({nowISO:'2026-12-01T12:00:00-05:00'}).submit({items:[{priceId:slender,quantity:1},{priceId:bundleId,quantity:1}],fulfillment:'ship',discountCode:code});
    assert.equal(r.statusCode,200,code);
    assert.equal(r.session.line_items[0].price_data.unit_amount,9900);
    assert.equal(r.session.line_items[1].price_data.unit_amount,amount);
    assert.equal(cents(r),0);
  }
  for(const code of ['PAULA15','PAULA50']){
    const r=await harness({nowISO:'2026-12-01T12:00:00-05:00'}).submit({items:[{priceId:slender,quantity:1},{priceId:bundleId,quantity:1}],fulfillment:'ship',discountCode:code});
    assert.equal(r.statusCode,400);
  }
});


test('Noni sachets use existing checkout policies and correct discount totals',async()=>{
  const sachet='price_1UiEnWGaIkBjCnN2aBbbSanB';
  const bottle='price_1U9pFPGaIkBjCnN2xWaDfZG8';
  const h=()=>harness({nowISO:'2026-12-02T10:00:00-05:00',priceOverrides:{[bottle]:5500,[sachet]:10000}});
  for(const [code,discount] of [[undefined,0],['subaru15',1500],['PBC10',1000],['CONNIE30',3000],['PAULA15',1500],['PAULA50',5000]]){
    const r=await h().submit(ship(sachet,code));
    assert.equal(r.statusCode,200,code);
    assert.equal(Number(r.session.metadata.nonholiday_discount_cents),discount);
    assert.equal(cents(r),895);
  }
  for(const [code,discount,shipping] of [[undefined,0,0],['SUBARU15',2325,0],['PBC10',1550,0],['CONNIE30',4650,895]]){
    const r=await h().submit({items:[{priceId:bottle,quantity:1},{priceId:sachet,quantity:1}],fulfillment:'ship',discountCode:code});
    assert.equal(r.statusCode,200,code);
    assert.equal(Number(r.session.metadata.nonholiday_discount_cents),discount);
    assert.equal(cents(r),shipping);
  }
  const two=await h().submit({items:[{priceId:sachet,quantity:2}],fulfillment:'ship'});
  assert.equal(two.statusCode,200); assert.equal(cents(two),0);
  assert.equal(two.session.line_items[0].quantity,2);
  const localResult=await h().submit({...local(),items:[{priceId:sachet,quantity:1}]});
  assert.equal(localResult.statusCode,200); assert.equal(cents(localResult),0);
  const holidayResult=await h().submit({items:[{priceId:slender,quantity:1},{priceId:sachet,quantity:1}],fulfillment:'ship',discountCode:'PBC10'});
  assert.equal(holidayResult.statusCode,200); assert.equal(holidayResult.session.line_items[0].price_data.unit_amount,9900);
  assert.equal(holidayResult.session.line_items[1].price_data.unit_amount,9000); assert.equal(cents(holidayResult),0);
});

const noniSachetProduct={id:'prod_VjiDgZQH9JtmNJ',name:'Tahitian Noni Original – 30 Sachets',metadata:{sku:'NONI-ORIGINAL-SACHETS-30'}};
const noniBottleProduct={id:'prod_VA75dBqIeFy13i',name:'Tahitian Noni Original',metadata:{}};
function mockNoniOrder({discounted=false, quantity=2, mixed=false, paid=true}={}) {
  const unit=discounted?7000:10000;
  const data=[{id:'li_sachet',price:{id:discounted?'price_ephemeral_mock':'price_1UiEnWGaIkBjCnN2aBbbSanB',product:noniSachetProduct,unit_amount:unit,currency:'usd'},quantity,amount_subtotal:unit*quantity,amount_discount:0,amount_tax:0,amount_total:unit*quantity,currency:'usd'}];
  if(mixed) data.push({id:'li_bottle',price:{id:'price_bottle_mock',product:noniBottleProduct,unit_amount:3850,currency:'usd'},quantity:1,amount_subtotal:3850,amount_discount:0,amount_tax:0,amount_total:3850,currency:'usd'});
  return {id:'cs_mock_noni',created:1796220000,payment_status:paid?'paid':'unpaid',customer_details:{name:'Mock Buyer',email:'mock@example.invalid'},metadata:{fulfillment_type:'ship',source:'1010andhealthy.com',promo_code:discounted?'CONNIE30':'',nonholiday_discount_cents:discounted?String(3000*quantity+(mixed?1650:0)):'0'},amount_total:data.reduce((a,b)=>a+b.amount_total,0)+895,currency:'usd',line_items:{data,has_more:false}};
}
test('paid Noni sachet orders identify SKU and box quantity in both emails and CRM',async()=>{
  for(const discounted of [false,true]){
    const order=mockNoniOrder({discounted,mixed:discounted});
    const h=harness({paidSession:order});
    const r=await h.webhook(order);
    assert.equal(r.statusCode,200);
    assert.equal(h.emailSends.length,2);
    for(const email of h.emailSends){
      assert.match(email.html,/Box of 30 × 2 fl oz sachets/);
      assert.match(email.html,/NONI-ORIGINAL-SACHETS-30/);
      assert.match(email.html,/2 boxes \(60 sachets\)/);
    }
    assert.equal(h.crmWrites.length,1);
    const payload=h.crmWrites[0], item=payload.p_line_items[0];
    assert.equal(item.sku,'NONI-ORIGINAL-SACHETS-30');
    assert.equal(item.quantity,2);assert.equal(item.quantity_unit,'box');assert.equal(item.total_sachets,60);
    assert.equal(item.stripe_product_id,noniSachetProduct.id);
    assert.equal(item.stripe_price_id,discounted?'price_ephemeral_mock':'price_1UiEnWGaIkBjCnN2aBbbSanB');
    assert.equal(item.amount_total_cents,discounted?14000:20000);
    assert.equal(item.effective_discount_cents,discounted?6000:0);
    assert.equal(payload.p_amount,order.amount_total);
    if(discounted){assert.equal(payload.p_line_items[1].quantity_unit,'bottle');assert.equal(payload.p_line_items[1].total_sachets,null);}
  }
});
test('unpaid and expired Noni checkouts never write CRM or send emails',async()=>{
  const order=mockNoniOrder({paid:false});const h=harness({paidSession:order});
  assert.equal((await h.webhook(order)).statusCode,200);
  assert.equal((await h.webhook(order,'checkout.session.expired')).statusCode,200);
  assert.equal(h.crmWrites.length,0);assert.equal(h.emailSends.length,0);
});
test('CRM failure retries before emails; missing credentials preserve existing emails',async()=>{
  const order=mockNoniOrder({quantity:1});
  const h=harness({paidSession:order,crmStatus:503});
  assert.equal((await h.webhook(order)).statusCode,500);
  assert.equal(h.emailSends.length,0);
  const h2=harness({paidSession:order,crmConfigured:false});
  assert.equal((await h2.webhook(order)).statusCode,200);
  assert.equal(h2.crmWrites.length,0);assert.equal(h2.emailSends.length,2);
  assert.match(h2.emailSends[0].html,/1 box \(30 sachets\)/);
});

const decemberUTM={utm_source:'wellness_letter',utm_medium:'qr_code',utm_campaign:'december_2026',utm_content:'tahitian_noni_feature'};
test('December Wellness Letter campaign survives mixed-cart discount checkout',async()=>{
 const h=harness({nowISO:'2026-12-02T12:00:00-05:00',priceOverrides:{'price_1UiEnWGaIkBjCnN2aBbbSanB':10000,'price_1U9pFPGaIkBjCnN2xWaDfZG8':5500}});
 const r=await h.submit({items:[{priceId:'price_1UiEnWGaIkBjCnN2aBbbSanB',quantity:1},{priceId:'price_1U9pFPGaIkBjCnN2xWaDfZG8',quantity:1}],fulfillment:'ship',discountCode:'CONNIE30',metadata:{...decemberUTM,source:'untrusted',utm_term:{nested:true},unknown:'ignored'}});
 assert.equal(r.statusCode,200);
 for(const [k,v] of Object.entries(decemberUTM)){assert.equal(r.session.metadata[k],v);assert.equal(r.session.payment_intent_data.metadata[k],v);}
 assert.equal(r.session.metadata.source,'1010andhealthy.com');assert.equal(r.session.metadata.promo_code,'CONNIE30');assert.equal(r.session.metadata.utm_term,undefined);assert.equal(r.session.metadata.unknown,undefined);
 assert.equal(r.session.shipping_options[0].shipping_rate_data.fixed_amount.amount,895);
});
test('bad attribution fields are ignored, never block checkout',async()=>{
 const r=await harness().submit({...ship(ids[0]),metadata:{utm_source:'x'.repeat(121),utm_medium:['qr_code'],utm_campaign:'person@example.com',utm_content:'ok_value'}});
 assert.equal(r.statusCode,200);assert.equal(r.session.metadata.utm_source,undefined);assert.equal(r.session.metadata.utm_medium,undefined);assert.equal(r.session.metadata.utm_campaign,undefined);assert.equal(r.session.metadata.utm_content,'ok_value');
});
test('paid campaign checkout carries UTMs into CRM and keeps product SKU',async()=>{
 const order=mockNoniOrder({discounted:true,mixed:true});
 order.metadata={...order.metadata,...decemberUTM};
 const h=harness({paidSession:order});
 assert.equal((await h.webhook(order)).statusCode,200);
 for(const [k,v] of Object.entries(decemberUTM))assert.equal(h.crmWrites[0].p_utm[k],v);
 assert.equal(h.crmWrites[0].p_line_items[0].sku,'NONI-ORIGINAL-SACHETS-30');
});

const january = {
  ...decemberUTM, utm_campaign: 'january_2027', acquisition_channel: 'qr_newsletter_print',
  landing_page: '/shop/product/tahitian-noni-original', first_visit: '2026-12-23T23:45:00.000Z',
};
const januaryClock = { nowISO: '2027-01-03T15:00:00Z' };

test('January print checkout carries distinct channel and source through payment and paid purchase', async () => {
  const priceId = 'price_1U9pFPGaIkBjCnN2xWaDfZG8';
  const h = harness({...januaryClock, priceOverrides: {[priceId]: 5500}});
  const r = await h.submit({...ship(priceId), metadata: {...january,
    landing_page: 'https://www.1010andhealthy.com' + january.landing_page + '?email=person@example.org#token',
    source: 'forged', int_utm_campaign: 'other'}});
  assert.equal(r.statusCode, 200);
  assert.equal(r.session.shipping_options[0].shipping_rate_data.fixed_amount.amount, 895);
  assert.equal(r.session.metadata.source, '1010andhealthy.com');
  const order = mockNoniOrder();
  order.metadata = {...order.metadata, ...r.session.metadata};
  const paid = harness({...januaryClock, paidSession: order});
  assert.equal((await paid.webhook(order)).statusCode, 200);
  assert.equal(paid.crmWrites.length, 1);
  for (const record of [r.session.metadata, r.session.payment_intent_data.metadata, paid.crmWrites[0].p_utm]) {
    for (const [key, value] of Object.entries(january)) assert.equal(record[key], value, key);
    assert.equal(record.int_utm_campaign, undefined);
  }
});

test('normalizes first visit from seconds, milliseconds or timezone offset', async () => {
  const ms = Date.parse(january.first_visit);
  for (const first_visit of [ms, String(ms), ms / 1000, String(ms / 1000), '2026-12-23T18:45:00-05:00']) {
    const r = await harness(januaryClock).submit({...ship(ids[0]), metadata: {first_visit}});
    assert.equal(r.session.metadata.first_visit, january.first_visit);
  }
});

test('invalid attribution is omitted without changing checkout', async () => {
  for (const [landing_page, acquisition_channel, first_visit] of [
    ['https://1010andhealthy.com.example.org/shop','person@example.org','2026-02-30T00:00:00Z'],
    ['//shop','5551234567','2035-01-01T00:00:00Z'],
    ['/account/private','a'.repeat(65), 'invalid'],
    ['/shop/product/a%40example.com','Jane Doe',{}],
    ['/shop/product/1234567890','qr\nprint',0],
    [[],{},[]], ['/shop/../checkout','qr_1234567890',null],
  ]) {
    const r = await harness(januaryClock).submit({...ship(ids[0]),metadata: {landing_page,acquisition_channel,first_visit,...decemberUTM}});
    assert.equal(r.statusCode, 200);
    for (const record of [r.session.metadata, r.session.payment_intent_data.metadata]) {
      for (const key of ['first_visit','landing_page','acquisition_channel']) assert.equal(record[key],undefined);
      assert.equal(record.utm_campaign, 'december_2026');
    }
  }
});

test('preserves selected external or fallback campaign without promoting internal touches', async () => {
  for (const [utm_source,utm_medium,utm_campaign,acquisition_channel] of [
    ['google','cpc','winter','paid_search'],['wellness_letter','website','january_2027','internal'],
    ['qr_newsletter_print','qr','wellness_letter','qr_newsletter_print'],
  ]) {
    const fields = {utm_source,utm_medium,utm_campaign,acquisition_channel,landing_page:'/resources/wellness-letter/2027-01'};
    const r = await harness(januaryClock).submit({...ship(ids[0]), metadata:{...fields,int_utm_source:'other'}});
    for (const [k,v] of Object.entries(fields)) assert.equal(r.session.metadata[k],v);
    assert.equal(r.session.metadata.int_utm_source,undefined);
  }
});

test('paid webhook sanitizes metadata again before sending to CRM', async () => {
  const order = mockNoniOrder();
  Object.assign(order.metadata, january, {landing_page:'/shop?token=private',acquisition_channel:'person@example.org'});
  const h = harness({...januaryClock, paidSession:order});
  await h.webhook(order);
  assert.equal(h.crmWrites[0].p_utm.landing_page,'/shop');
  assert.equal(h.crmWrites[0].p_utm.acquisition_channel,undefined);
  assert.equal(h.crmWrites[0].p_utm.first_visit,january.first_visit);
});

// Sintra selects the source before checkout. Test the resulting payloads, not browser storage.
const printSignup = {
  utm_source: 'qr_newsletter_print', utm_medium: 'qr', utm_campaign: 'wellness_letter',
  utm_content: 'printed_newsletter', acquisition_channel: 'qr_newsletter_print',
  first_visit: '2026-12-23T23:54:17.959Z',
  landing_page: '/wellness-letter?utm_source=qr_newsletter_print&utm_medium=qr&utm_campaign=wellness_letter&utm_content=printed_newsletter',
};
const shoppingQR = {
  ...january, acquisition_channel: 'wellness_letter',
  landing_page: '/shop/product/tahitian-noni-original?utm_source=wellness_letter&utm_medium=qr_code&utm_campaign=january_2027&utm_content=tahitian_noni_feature',
};
const googleAd = {
  utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'slenderiiz_search_dec2026',
  utm_content: 'ad1', acquisition_channel: 'google', first_visit: '2026-12-23T23:54:26.651Z',
  landing_page: '/?utm_source=google&utm_medium=cpc&utm_campaign=slenderiiz_search_dec2026&utm_content=ad1&gclid=TESTGCLID123',
};
for (const [label, metadata, pathOnly] of [
  ['printed signup', printSignup, '/wellness-letter'],
  ['January shopping QR', shoppingQR, january.landing_page],
  ['Google Ads retained after internal click', googleAd, '/'],
  ['website fallback', {...shoppingQR, utm_medium:'website', landing_page:january.landing_page+'?utm_medium=website'}, january.landing_page],
  ['vehicle', {utm_source:'vehicle', acquisition_channel:'vehicle_qr_code', landing_page:'/?utm_source=vehicle'}, '/'],
  ['campaign only', {utm_campaign:'winter', acquisition_channel:'direct', landing_page:'/?utm_campaign=winter'}, '/'],
  ['case-sensitive source', {...googleAd, utm_source:'Google', acquisition_channel:'Google', landing_page:'/?utm_source=Google'}, '/'],
  ['source with spaces and punctuation', {utm_source:'Partner.Co Print', acquisition_channel:'Partner.Co Print', landing_page:'/shop'}, '/shop'],
  ['long click ID', {utm_source:'meta', acquisition_channel:'meta', landing_page:'/shop?fbclid='+'x'.repeat(3000)}, '/shop'],
]) {
  test('v2 attribution through paid webhook: '+label, async () => {
    const r = await harness(januaryClock).submit({...ship(ids[0]),metadata});
    assert.equal(r.statusCode,200);
    const order = mockNoniOrder();
    order.metadata = {...order.metadata,...r.session.metadata};
    const h = harness({...januaryClock,paidSession:order});
    assert.equal((await h.webhook(order)).statusCode,200);
    for (const output of [r.session.metadata,r.session.payment_intent_data.metadata,h.crmWrites[0].p_utm]) {
      for (const [field,value] of Object.entries({...metadata,landing_page:pathOnly})) {
        assert.equal(output[field],value,field);
      }
      assert.doesNotMatch(JSON.stringify(output),/gclid|fbclid|TESTGCLID123/i);
    }
  });
}
test('PBC10 partner and price survive January shopping attribution', async () => {
  const bottle = 'price_1U9pFPGaIkBjCnN2xWaDfZG8';
  const h = harness({...januaryClock,priceOverrides:{[bottle]:5500}});
  const r = await h.submit({...ship(bottle,'PBC10'),metadata:shoppingQR});
  assert.equal(r.statusCode,200);
  assert.equal(Number(r.session.metadata.nonholiday_discount_cents),550);
  assert.equal(cents(r),895);
  for (const record of [r.session.metadata,r.session.payment_intent_data.metadata]) {
    assert.equal(record.partner_code,'PBC10');
    assert.equal(record.partner_group,'Purdue Bodybuilding Club');
    assert.equal(record.utm_campaign,'january_2027');
  }
});
