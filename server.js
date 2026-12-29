require('dotenv').config();
const express = require('express');
const cors = require('cors');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { checkoutShippingDetails } = require('./checkout-session-utils');
let Resend;
try { Resend = require('resend').Resend; } catch(e) { console.warn('Resend not installed'); }

const app = express();
const PORT = process.env.PORT || 3001;
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// ─── CORS ────────────────────────────────────────────────────────────────────
const allowedOrigins = [
  'https://www.1010andhealthy.com',
  'https://1010andhealthy.com',
  'https://brandon-mullen-health.sintra.site',
  'http://localhost:3000',
];

// Same-origin confirmation lives on the API host, separate from storefront CORS.
app.get('/api/confirm-email', (req,res)=>require('./email-confirmation').page(req,res));
app.post('/api/confirm-email', (req,res,next)=>{
  const origin=process.env.CONFIRMATION_ORIGIN;
  if (!origin || req.headers.origin!==origin || !req.is('application/json')) return res.sendStatus(403);
  next();
},express.json({limit:'2kb'}),(req,res)=>require('./email-confirmation').confirm(req,res));

// Keep inquiry errors and CORS isolated from checkout and the other routes.
const inquiryPath='/api/site-inquiry';
const intakeOrigins=['https://www.1010andhealthy.com'];
if(process.env.NODE_ENV==='test' && !process.env.RAILWAY_PROJECT_ID)
  intakeOrigins.push('http://localhost:3000');
function requireStorefront(req,res,next){
  res.set('Cache-Control','no-store');
  if(!intakeOrigins.includes(req.headers.origin))return res.sendStatus(403);
  next();
}
function inquiryOrigin(req,res,next){
  res.set('Cache-Control','no-store');
  res.on('finish',()=>{
    if(res.statusCode<400)return;
    const form=req.body?.form;
    const funnel=['start','shop-quiz','contact','order-text'].includes(form)?form:'unknown';
    console.warn(JSON.stringify({event:'inquiry_failure',method:req.method,funnel,status:res.statusCode}));
  });
  requireStorefront(req,res,next);
}
const inquiryCors=cors({origin:intakeOrigins,methods:['POST','OPTIONS'],allowedHeaders:['Content-Type']});
app.options(inquiryPath,inquiryOrigin,inquiryCors);
// A bounded, test-only inbox. Never send the original request to a fallback.
app.post(inquiryPath,inquiryOrigin,inquiryCors,(req,res,next)=>{
  if(!req.is('application/json'))return res.sendStatus(415);
  express.json({limit:'12kb',inflate:false})(req,res,err=>{
    if(err)return res.sendStatus(err.status===413?413:400);
    next();
  });
},(req,res)=>require('./crm-intake').intake(req,res));

// Apply the exact same host boundary before general storefront CORS.
for(const source of ['quiz','guide','ebook']){
  const path='/api/'+source+'-consent';
  app.options(path,requireStorefront,inquiryCors);
  app.post(path,requireStorefront,inquiryCors,(req,res,next)=>{
    if(!req.is('application/json'))return res.sendStatus(415);
    express.json({limit:'32kb',inflate:false})(req,res,err=>{
      if(err)return res.sendStatus(err.status===413?413:400);
      next();
    });
  },(req,res)=>require('./quiz-consent')(req,res,source));
}

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true,
}));

// ─── BODY PARSING ────────────────────────────────────────────────────────────
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), handleWebhook);
app.use(express.json());
// ─── HEALTH CHECK ────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: '10:10 and Healthy API', checkout_revision: 'slenderiiz-holiday-v1', fulfillment_revision: 'noni-sachets-v1', attribution_revision: 'wellness-letter-utm-v2', crm_configured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY), timestamp: new Date().toISOString() });
});

app.get('/', (req, res) => {
  res.json({ status: 'ok', message: '10:10 and Healthy API is running.' });
});

// ─── CREATE CHECKOUT SESSION ─────────────────────────────────────────────────
const {
  validateItems, shippingOptions, isLocalDelivery, SLENDERIIZ_PRICE_ID,
  SLENDERIIZ_PRODUCT_ID, HOLIDAY_COUPON_ID, HOLIDAY_REGULAR_CENTS,
  HOLIDAY_SALE_CENTS, HOLIDAY_SAVINGS_CENTS, holidaySaleWindowActive,
  holidayCouponValid, discountedSubaruUnitCents, discountedLine,
} = require('./checkout-policy');

async function verifiedHolidayCoupon() {
  return holidayCouponValid(await stripe.coupons.retrieve(HOLIDAY_COUPON_ID));
}

// Public sale status for the website. Neither a browser clock nor a UTM code grants the price.
app.get('/api/holiday-slenderiiz', async (_req, res) => {
  res.set?.('Cache-Control', 'no-store');
  const inWindow = holidaySaleWindowActive(new Date(Date.now()));
  let active = false;
  if (inWindow) {
    try { active = await verifiedHolidayCoupon(); }
    catch (err) {
      console.error(JSON.stringify({event:'holiday_status_failed',error:err.code || err.message}));
      return res.status(503).json({saleActive:false,error:'holiday_status_unavailable'});
    }
  }
  return res.json({
    saleActive: active,
    productId: SLENDERIIZ_PRODUCT_ID,
    priceId: SLENDERIIZ_PRICE_ID,
    regularUnitCents: HOLIDAY_REGULAR_CENTS,
    currentUnitCents: active ? HOLIDAY_SALE_CENTS : HOLIDAY_REGULAR_CENTS,
    savingsPerUnitCents: active ? HOLIDAY_SAVINGS_CENTS : 0,
    endsAt: '2027-01-01T00:00:00-05:00',
    timezone: 'America/Indiana/Indianapolis',
    stacking: 'Holiday price never stacks with another discount on Slenderiiz',
  });
});
async function verifyLocalDeliveryAddress(address) {
  if (!process.env.GOOGLE_MAPS_GEOCODING_API_KEY) throw new Error('geocoding_not_configured');
  if (!address || typeof address !== 'object') return false;
  const { line1, line2, city, state, postalCode } = address;
  if (![line1,city,state,postalCode].every(x => typeof x === 'string' && x.trim() && x.length < 150)) return false;
  if (line2 != null && (typeof line2 !== 'string' || line2.length > 150)) return false;
  if (!/^\d{5}(-\d{4})?$/.test(postalCode.trim())) return false;
  if (!/^(IN|Indiana)$/i.test(state.trim())) return false;
  if (/\bP\s*\.?\s*O\s*\.?\s*Box\b/i.test(line1)) return false;
  const postalFive = postalCode.trim().slice(0,5);
  const q = new URLSearchParams({address:[line1,city,state,postalCode,'USA'].join(', '),key:process.env.GOOGLE_MAPS_GEOCODING_API_KEY});
  const response = await fetch('https://maps.googleapis.com/maps/api/geocode/json?'+q,{signal:AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error('geocoding_unavailable');
  const data = await response.json();
  if (data.status === 'ZERO_RESULTS') return false;
  if (data.status !== 'OK' || !Array.isArray(data.results)) throw new Error('geocoding_error');
  return data.results.some(r => {
    if (r.partial_match) return false;
    const components=r.address_components||[];
    const part=t=>components.find(c=>c.types.includes(t));
    return ['ROOFTOP','RANGE_INTERPOLATED'].includes(r.geometry?.location_type)
      && part('administrative_area_level_1')?.short_name==='IN'
      && part('country')?.short_name==='US'
      && part('postal_code')?.long_name?.slice(0,5)===postalFive
      && !!part('street_number')
      && isLocalDelivery(r.geometry.location.lat,r.geometry.location.lng);
  });
}

// Only retain public storefront paths. Never copy a raw URL, query or fragment.
function publicLandingPath(input) {
  if (typeof input !== 'string') return;
  // Discard click IDs and other query data before checking the path length.
  const raw = input.split(/[?#]/, 1)[0].trim();
  const path = raw.replace(/^https:\/\/(?:www\.)?1010andhealthy\.com(?=\/|$)/i, '');
  if (!path && raw) return '/';
  if (path.length > 120 || /\d{6}/.test(path)) return;
  if (/^\/(?:(?:about|contact|shop|local|resources|health-goals|start|ebook|electrolytes|wellness-letter|videos|testimonials|partner)\/?)?$/.test(path)
      || /^\/go\/wellness-newsletter-print\/?$/.test(path)
      || /^\/resources\/wellness-letter(?:\/20\d\d-(?:0[1-9]|1[012]))?\/?$/.test(path)
      || /^\/shop\/product\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(path)) return path;
}

function firstVisitISO(input) {
  const value = typeof input === 'string' ? input.trim() :
    typeof input === 'number' ? String(input) : '';
  let ms;
  if (/^\d{10}(?:\d{3})?$/.test(value)) {
    ms = Number(value) * (value.length === 10 ? 1000 : 1);
  } else if (/^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    const date = value.slice(0, 10);
    const day = Date.parse(date);
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return;
    ms = Date.parse(value);
  }
  if (ms >= Date.UTC(2000, 0, 1) && ms <= Date.now() + 300000) return new Date(ms).toISOString();
}

// Client-supplied attribution is reporting data only, never price or discount authority.
function checkoutCampaignMetadata(metadata) {
  const result = {};
  for (const field of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']) {
    const value = metadata?.[field];
    if (typeof value === 'string') {
      const clean = value.trim();
      if (clean && clean.length <= 120 && /^[a-zA-Z0-9][a-zA-Z0-9_. -]*$/.test(clean)) result[field] = clean;
    }
  }
  // The frontend copies the selected source verbatim except for direct/vehicle.
  // Preserve its case and allow punctuation only when the validated source matches.
  const channel = typeof metadata?.acquisition_channel === 'string'
    ? metadata.acquisition_channel.trim() : '';
  if (channel && !/\d{6}/.test(channel) &&
      (channel === result.utm_source || /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(channel))) {
    result.acquisition_channel = channel;
  }
  const landing = publicLandingPath(metadata?.landing_page);
  const first = firstVisitISO(metadata?.first_visit);
  if (landing) result.landing_page = landing;
  if (first) result.first_visit = first;
  return result;
}
app.post('/api/create-checkout-session', async (req, res) => {
  const requestId = require('crypto').randomUUID();
  const log = { requestId, event: 'checkout_create', taxEnabled: process.env.TAX_ENABLED === 'true' };
  const bad = (reason, message) => {
    console.warn(JSON.stringify({ ...log, result: 'rejected', reason }));
    return res.status(400).json({ error: message, requestId });
  };
  try {
    const {
      items, fulfillment, discountCode, promo_code: requestedPromoCode,
      partner_group: requestedPartnerGroup, partner_code: requestedPartnerCode,
      customerEmail, metadata, deliveryAddress,
    } = req.body || {};
    // The storefront may send either discountCode or promo_code. Never accept
    // conflicting inputs (including metadata) as a way to stack discounts.
    const codeValues = [discountCode, requestedPromoCode, metadata?.promo_code]
      .filter(v => v != null && String(v).trim())
      .map(v => String(v).trim().toUpperCase());
    if (new Set(codeValues).size > 1) {
      return bad('discount_not_stackable', 'Only one discount code can be applied.');
    }
    const normalizedCode = codeValues[0] || '';
    const requestedPartner = requestedPartnerCode ?? metadata?.partner_code ?? '';
    const suppliedPartnerCode = String(requestedPartner).trim().toUpperCase();
    if ((normalizedCode === 'PBC10' && suppliedPartnerCode && suppliedPartnerCode !== 'PBC10') ||
        (normalizedCode !== 'PBC10' && suppliedPartnerCode === 'PBC10')) {
      return bad('discount_not_stackable', 'Partner discounts cannot be combined with another code.');
    }
    const partnerGroup = normalizedCode === 'PBC10'
      ? 'Purdue Bodybuilding Club'
      : String(requestedPartnerGroup ?? metadata?.partner_group ?? '')
          .replace(/[^a-zA-Z0-9 &,.-]/g, '').slice(0, 80);
    const partnerCode = normalizedCode === 'PBC10'
      ? 'PBC10' : suppliedPartnerCode.replace(/[^A-Z0-9-]/g, '').slice(0, 40);
    log.itemCount = Array.isArray(items) ? items.length : 0;
    log.priceIds = Array.isArray(items) ? items.map(i => i?.priceId) : [];
    try { validateItems(items); } catch (err) {
      return bad(err.message, 'Your cart contains an invalid item. Please refresh and try again.');
    }
    if (fulfillment !== 'ship' && fulfillment !== 'local_delivery') {
      return bad('invalid_fulfillment', 'Please select shipping or local delivery.');
    }
    if (fulfillment === 'local_delivery') {
      let eligible;
      try { eligible = await verifyLocalDeliveryAddress(deliveryAddress); }
      catch (error) {
        console.error(JSON.stringify({ ...log, event: 'delivery_verification_failed', reason: error.message }));
        return res.status(503).json({error:'Delivery verification is temporarily unavailable. Please select shipping.',requestId});
      }
      if (!eligible) return bad('ineligible_delivery_address','Address is outside the verified local delivery area. Please select shipping.');
    }
    const prices = await Promise.all([...new Set(items.map(i => i.priceId))].map(id => stripe.prices.retrieve(id)));
    const priceById = new Map(prices.map(p => [p.id, p]));
    if (prices.some(p => !p.active || p.currency !== 'usd' || !Number.isSafeInteger(p.unit_amount) || p.type !== 'one_time')) {
      return bad('inactive_or_invalid_price', 'A product in your cart is currently unavailable.');
    }
    const subtotalCents = items.reduce((sum, i) => sum + priceById.get(i.priceId).unit_amount * i.quantity, 0);
    if (!Number.isSafeInteger(subtotalCents)) return bad('subtotal_overflow', 'Please reduce your cart quantity.');
    const holidayUnits = holidaySaleWindowActive(new Date(Date.now()))
      ? items.filter(i => i.priceId === SLENDERIIZ_PRICE_ID).reduce((n, i) => n + i.quantity, 0) : 0;
    const holidayActive = holidayUnits > 0;
    if (holidayActive) {
      const price = priceById.get(SLENDERIIZ_PRICE_ID);
      const product = typeof price?.product === 'string' ? price.product : price?.product?.id;
      if (price?.unit_amount !== HOLIDAY_REGULAR_CENTS || product !== SLENDERIIZ_PRODUCT_ID) {
        return bad('holiday_price_mismatch', 'Holiday pricing is temporarily unavailable. Please contact us.');
      }
      if (!(await verifiedHolidayCoupon())) {
        return res.status(503).json({error:'Holiday pricing is temporarily unavailable. Please try again later.',requestId});
      }
    }
    const holidaySavingsCents = holidayUnits * HOLIDAY_SAVINGS_CENTS;
    let discountCents = 0;
    let discounts;
    let inlineSubaruPricing = false;
    let inlineConniePercentOff = 0;
    let inlinePbcPricing = false;
    if (normalizedCode) {
      const code = normalizedCode;
      if (code === 'PBC10') {
        // The existing Stripe PBC10 coupon is unrestricted. In holiday mixed carts
        // an ordinary session-wide promotion would also discount $99 Slenderiiz.
        // Verify the existing promotion, then discount only non-holiday lines
        // through server-calculated prices; never attach two coupons.
        const [coupon, promo] = await Promise.all([
          stripe.coupons.retrieve('PBC10_2026_2027'),
          stripe.promotionCodes.retrieve('promo_1UfiBiGaIkBjCnN20zKeFApq'),
        ]);
        const reference = promo?.promotion?.coupon ?? promo?.coupon;
        const promoCouponId = typeof reference === 'string' ? reference : reference?.id;
        if (!coupon.valid || coupon.percent_off !== 10 || coupon.duration !== 'once' ||
            !promo?.active || promo.code?.toUpperCase() !== 'PBC10' ||
            promoCouponId !== coupon.id ||
            (promo.max_redemptions != null && promo.times_redeemed >= promo.max_redemptions)) {
          return bad('pbc10_unavailable', 'PBC10 is currently unavailable.');
        }
        const eligibleItems = items.filter(i => {
          const price = priceById.get(i.priceId);
          const productId = typeof price.product === 'string' ? price.product : price.product?.id;
          return !(holidayActive && productId === SLENDERIIZ_PRODUCT_ID);
        });
        if (!eligibleItems.length) {
          return bad('pbc10_no_eligible_products',
            'PBC10 cannot discount Slenderiiz Drops during the holiday sale.');
        }
        if (holidayActive) {
          inlinePbcPricing = true;
          discountCents = eligibleItems.reduce((sum, i) => {
            const unitCents = priceById.get(i.priceId).unit_amount;
            return sum + (unitCents - Math.round(unitCents * 0.90)) * i.quantity;
          }, 0);
        } else {
          discountCents = Math.round(subtotalCents * 0.10);
          discounts = [{ promotion_code: promo.id }];
        }
      } else if (code === 'SUBARU15') {
        const coupon = await stripe.coupons.retrieve(process.env.NODE_ENV === 'test' && process.env.TEST_SUBARU_COUPON_ID ? process.env.TEST_SUBARU_COUPON_ID : 'eBftR5rn');
        if (!coupon.valid || coupon.percent_off !== 15) {
          return bad('inactive_discount', 'SUBARU15 is temporarily unavailable.');
        }
        if (holidayActive) {
          const otherItems = items.filter(i => i.priceId !== SLENDERIIZ_PRICE_ID);
          if (!otherItems.length) {
            return bad('discount_not_stackable', 'SUBARU15 cannot be combined with the Slenderiiz holiday price.');
          }
          // Stripe's percentage coupon would also discount Slenderiiz. Instead, price
          // only the OTHER products at 85% per unit and never attach two coupons.
          inlineSubaruPricing = true;
          discountCents = otherItems.reduce((sum, i) => sum +
            (priceById.get(i.priceId).unit_amount -
             discountedSubaruUnitCents(priceById.get(i.priceId).unit_amount)) * i.quantity, 0);
        } else {
          discountCents = Math.round(subtotalCents * 0.15);
          discounts = [{ coupon: coupon.id }];
        }
      } else if (code === 'CONNIE15' || code === 'CONNIE30') {
        // Connie's holiday codes discount non-Slenderiiz products at their respective rates.
        // The $99 holiday price on Slenderiiz must remain untouched. We use
        // server-priced line items rather than a session-wide Stripe discount
        // to guarantee that mixed carts never get an extra discount on drops.
        const percentOff = code === 'CONNIE30' ? 30 : 15;
        const expectedCouponId = code === 'CONNIE30'
          ? 'CONNIE30_NONSLENDERIIZ_2026' : 'CONNIE15_NONSLENDERIIZ_2026';
        const expectedExpiration = 1798779599; // Dec 31 2026, 23:59:59 EST
        if (!holidaySaleWindowActive(new Date(Date.now()))) {
          return bad('connie_expired', `${code} is valid only through December 31, 2026.`);
        }
        const [coupon, promoList] = await Promise.all([
          stripe.coupons.retrieve(expectedCouponId),
          stripe.promotionCodes.list({ code, active: true, limit: 100 }),
        ]);
        const promo = promoList.data.find(p => {
          const reference = p.promotion?.coupon ?? p.coupon;
          const id = typeof reference === 'string' ? reference : reference?.id;
          return id === expectedCouponId;
        });
        if (!coupon.valid || coupon.percent_off !== percentOff ||
            coupon.duration !== 'once' || coupon.redeem_by !== expectedExpiration ||
            !promo || !promo.active || promo.code?.toUpperCase() !== code ||
            promo.expires_at !== expectedExpiration) {
          return bad('connie_unavailable', `${code} is currently unavailable.`);
        }
        const eligibleItems = items.filter(i => {
          const product = priceById.get(i.priceId).product;
          const id = typeof product === 'string' ? product : product?.id;
          return id !== SLENDERIIZ_PRODUCT_ID;
        });
        if (!eligibleItems.length) {
          return bad('connie_no_eligible_products',
            `${code} applies to products other than Slenderiiz Drops.`);
        }
        const allowedProducts = coupon.applies_to?.products;
        if (Array.isArray(allowedProducts) && eligibleItems.some(i => {
          const product = priceById.get(i.priceId).product;
          const id = typeof product === 'string' ? product : product?.id;
          return !allowedProducts.includes(id);
        })) {
          return bad('connie_ineligible_product', `A product in your cart is not eligible for ${code}.`);
        }
        inlineConniePercentOff = percentOff;
        discountCents = eligibleItems.reduce((sum, i) => {
          const unitCents = priceById.get(i.priceId).unit_amount;
          return sum + (unitCents - Math.round(unitCents * (100 - percentOff) / 100)) * i.quantity;
        }, 0);
      } else if (code === 'BABYGIRL37') {
        // Unique one-time offer. Never discount another product or an altered cart.
        const vinaliPriceId = 'price_1U9pFPGaIkBjCnN2doJXxoX9';
        if (items.length !== 1 || items[0].priceId !== vinaliPriceId || items[0].quantity !== 2) {
          return bad('babygirl37_cart_restriction', 'BABYGIRL37 is valid only when your cart contains exactly two bottles of Vińali.');
        }
        const [coupon, promo] = await Promise.all([
          stripe.coupons.retrieve('BABYGIRL37'),
          stripe.promotionCodes.retrieve('promo_1USJxnGaIkBjCnN227OlEj6I'),
        ]);
        if (!coupon.valid || coupon.percent_off !== 37 || coupon.max_redemptions !== 1 ||
            coupon.times_redeemed >= 1 || !promo.active || promo.code?.toUpperCase() !== 'BABYGIRL37' ||
            promo.max_redemptions !== 1 || promo.times_redeemed >= 1) {
          return bad('inactive_discount', 'BABYGIRL37 has already been used or is no longer available.');
        }
        discountCents = Math.round(subtotalCents * 0.37);
        discounts = [{ promotion_code: promo.id }];
      } else if (code === 'SWIM15') {
        // Swim-A-Thon: both Oct 24 and Oct 25, 2026, inclusive through 23:59:59
        // in America/Indiana/Indianapolis. Do not hard-code a UTC offset.
        const eventLocal = Object.fromEntries(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'America/Indiana/Indianapolis',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hourCycle: 'h23',
          }).formatToParts(new Date(Date.now()))
            .filter(p => p.type !== 'literal')
            .map(p => [p.type, p.value])
        );
        const localClock = [eventLocal.year, eventLocal.month, eventLocal.day,
          eventLocal.hour, eventLocal.minute, eventLocal.second].join('');
        if (localClock < '20261024000000' || localClock > '20261025235959') {
          return bad('swim15_outside_event', 'SWIM15 is valid only on October 24-25, 2026.');
        }
        const max2PriceId = 'price_1U9pFQGaIkBjCnN2nD8BYKvB';
        const eligibleSubtotalCents = items.reduce((sum, item) =>
          sum + (item.priceId === max2PriceId ? priceById.get(item.priceId).unit_amount * item.quantity : 0), 0);
        if (eligibleSubtotalCents === 0) {
          return bad('swim15_product_required', 'SWIM15 applies only to Max2.0. Add at least one box to use it.');
        }
        const expectedCouponId = 'SWIM15_MAX2_20261025';
        const expectedExpiration = 1792987199; // 2026-10-26 03:59:59 UTC
        // Resolve by active code and expected coupon so replacing the old promotion
        // does not require hard-coding an unrelated Stripe-generated promo ID.
        const [coupon, promoList] = await Promise.all([
          stripe.coupons.retrieve(expectedCouponId),
          stripe.promotionCodes.list({ code: 'SWIM15', active: true, limit: 100 }),
        ]);
        const promo = promoList.data.find(p => {
          const reference = p.promotion?.coupon ?? p.coupon;
          const id = typeof reference === 'string' ? reference : reference?.id;
          return id === expectedCouponId;
        });
        if (!coupon.valid || coupon.percent_off !== 15 ||
            coupon.redeem_by !== expectedExpiration ||
            coupon.max_redemptions != null ||
            !promo || !promo.active || promo.code?.toUpperCase() !== 'SWIM15' ||
            promo.expires_at !== expectedExpiration ||
            promo.max_redemptions != null) {
          return bad('swim15_unavailable', 'SWIM15 is currently unavailable. Please contact us.');
        }
        // Only Max2.0 line items are discounted. The replacement Stripe coupon
        // must also be restricted to product prod_VA72rCQojj8rBW.
        discountCents = Math.round(eligibleSubtotalCents * 0.15);
        discounts = [{ promotion_code: promo.id }];
      } else if (code === 'PAULA15' || code === 'PAULA50') {
        const expected = code === 'PAULA15'
          ? { id: 'sW91D4PJ', percent: 15 } : { id: 'A8OiiVt7', percent: 50 };
        const [coupon, list] = await Promise.all([
          stripe.coupons.retrieve(expected.id),
          stripe.promotionCodes.list({ code, active: true, limit: 100 }),
        ]);
        const promo = list.data.find(p => {
          const ref = p.promotion?.coupon ?? p.coupon;
          return (typeof ref === 'string' ? ref : ref?.id) === expected.id;
        });
        if (!coupon.valid || coupon.percent_off !== expected.percent ||
            coupon.max_redemptions !== 2 || coupon.times_redeemed >= 2 ||
            !promo?.active || promo.code?.toUpperCase() !== code ||
            promo.max_redemptions !== 2 || promo.times_redeemed >= 2) {
          return bad('paula_unavailable', 'This discount is currently unavailable.');
        }
        // Stripe must record redemption of these limited-use coupons. An unrestricted
        // percentage coupon cannot safely be applied to a protected holiday line.
        if (holidayActive) {
          return bad('limited_discount_holiday_cart', 'Please purchase holiday Slenderiiz separately to use this limited-use discount.');
        }
        discountCents = Math.round(subtotalCents * expected.percent / 100);
        discounts = [{ promotion_code: promo.id }];
      } else {
        // Future general percentage offers must explicitly opt in via Stripe promotion
        // metadata. Do not accidentally expose private, retired, or product-only codes.
        const list = await stripe.promotionCodes.list({ code, active: true, limit: 100 });
        const promo = list.data.find(p => p.active && p.code?.toUpperCase() === code &&
          p.metadata?.storefront_scope === 'general_percentage');
        if (!promo) return bad('unsupported_discount', 'This discount code is not supported.');
        const ref = promo.promotion?.coupon ?? promo.coupon;
        const couponId = typeof ref === 'string' ? ref : ref?.id;
        if (!couponId) return bad('unsupported_discount', 'This discount code is not supported.');
        const coupon = await stripe.coupons.retrieve(couponId);
        if (!coupon.valid || !Number.isFinite(coupon.percent_off) ||
            coupon.percent_off <= 0 || coupon.percent_off > 100 ||
            coupon.applies_to?.products?.length || promo.customer || promo.customer_account ||
            promo.restrictions?.first_time_transaction || promo.restrictions?.minimum_amount != null ||
            (promo.max_redemptions != null && promo.times_redeemed >= promo.max_redemptions) ||
            (coupon.max_redemptions != null && coupon.times_redeemed >= coupon.max_redemptions)) {
          return bad('unsupported_discount', 'This discount code is not supported.');
        }
        if (holidayActive) {
          if (promo.max_redemptions != null || coupon.max_redemptions != null) {
            return bad('limited_discount_holiday_cart', 'Please purchase holiday Slenderiiz separately to use this limited-use discount.');
          }
          const eligibleItems = items.filter(i => i.priceId !== SLENDERIIZ_PRICE_ID);
          if (!eligibleItems.length) return bad('discount_not_stackable', 'This code cannot discount the holiday price.');
          inlineConniePercentOff = coupon.percent_off;
          discountCents = eligibleItems.reduce((sum, i) => {
            const unit = priceById.get(i.priceId).unit_amount;
            return sum + (unit - Math.round(unit * (100 - coupon.percent_off) / 100)) * i.quantity;
          }, 0);
        } else {
          discountCents = Math.round(subtotalCents * coupon.percent_off / 100);
          discounts = [{ promotion_code: promo.id }];
        }
      }
      log.discountCodeApplied = true;
    }
    const campaignMetadata = checkoutCampaignMetadata(metadata);
    const qualifyingCents = Math.max(0, subtotalCents - discountCents - holidaySavingsCents);
    log.subtotalCents = subtotalCents;
    log.discountCents = discountCents + holidaySavingsCents;
    log.holidayUnits = holidayUnits;
    log.qualifyingCents = qualifyingCents;
    log.shippingCents = fulfillment === 'local_delivery' ? 0 : (qualifyingCents > 12500 ? 0 : 895);
    log.fulfillment = fulfillment;
    const params = {
      ui_mode: 'embedded', mode: 'payment',
      line_items: items.map(i => {
        const price = priceById.get(i.priceId);
        if (holidayActive && i.priceId === SLENDERIIZ_PRICE_ID) {
          return discountedLine(price, HOLIDAY_SALE_CENTS, i.quantity);
        }
        const product = typeof price.product === 'string' ? price.product : price.product?.id;
        if (inlineSubaruPricing || inlinePbcPricing ||
            (inlineConniePercentOff && product !== SLENDERIIZ_PRODUCT_ID)) {
          const unitCents = inlineSubaruPricing
            ? discountedSubaruUnitCents(price.unit_amount)
            : inlinePbcPricing
              ? Math.round(price.unit_amount * 0.90)
              : Math.round(price.unit_amount * (100 - inlineConniePercentOff) / 100);
          return discountedLine(price, unitCents, i.quantity);
        }
        return { price: i.priceId, quantity: i.quantity };
      }),
      // Stripe defaults to no in-checkout promotion code entry. Do not combine discounts with allow_promotion_codes.
      discounts,
      shipping_address_collection: fulfillment === 'ship' ? { allowed_countries: ['US'] } : undefined,
      shipping_options: shippingOptions(qualifyingCents, fulfillment),
      automatic_tax: { enabled: log.taxEnabled },
      return_url: `${process.env.CLIENT_URL}/shop/order-confirmation?session_id={CHECKOUT_SESSION_ID}`,
      customer_email: customerEmail || undefined,
      metadata: {
        fulfillment_type: fulfillment,
        delivery_address: fulfillment === 'local_delivery' ? [deliveryAddress.line1,deliveryAddress.line2,deliveryAddress.city,deliveryAddress.state,deliveryAddress.postalCode].filter(Boolean).join(', ').slice(0,500) : '',
        customer_first_name: metadata?.firstName || '',
        customer_last_name: metadata?.lastName || '',
        customer_phone: metadata?.phone || '',
        order_notes: metadata?.notes || '',
        source: '1010andhealthy.com',
        ...campaignMetadata,
        holiday_offer: holidayActive ? HOLIDAY_COUPON_ID : '',
        holiday_label: holidayActive ? 'Slenderiiz Holiday Special Nov-Dec 2026' : '',
        holiday_units: String(holidayUnits),
        holiday_savings_cents: String(holidaySavingsCents),
        nonholiday_discount_cents: String(discountCents),
        discount_code_entered: normalizedCode.slice(0, 40),
        promo_code: normalizedCode.slice(0, 40),
        partner_group: partnerGroup,
        partner_code: partnerCode,
      },
      // Keep attribution on the payment as well as the Checkout Session so
      // downstream Stripe order/CRM integrations can read it after payment.
      payment_intent_data: { metadata: {
        ...campaignMetadata,
        promo_code: normalizedCode.slice(0, 40),
        partner_group: partnerGroup,
        partner_code: partnerCode,
      }},
      // Card-only Checkout: do not request Link's accelerated verification flow.
      payment_method_types: ['card'],
    };
    const session = await stripe.checkout.sessions.create(params);
    console.info(JSON.stringify({ ...log, result: 'created', sessionId: session.id }));
    return res.json({ clientSecret: session.client_secret });
  } catch (err) {
    console.error(JSON.stringify({ ...log, result: 'error', stripeErrorCode: err.code || null, stripeErrorParam: err.param || null, message: err.message }));
    return res.status(500).json({ error: 'Checkout is temporarily unavailable. Please try again or contact us.', requestId });
  }
});

// ─── RETRIEVE SESSION ─────────────────────────────────────────────────────────
app.get('/api/checkout-session/:sessionId', async (req, res) => {
  try {
    const session = await stripe.checkout.sessions.retrieve(req.params.sessionId, {
      expand: ['line_items', 'line_items.data.price.product', 'customer'],
    });
    res.json({
      id: session.id,
      status: session.status,
      payment_status: session.payment_status,
      customer_email: session.customer_details?.email,
      customer_name: session.customer_details?.name,
      amount_total: session.amount_total,
      amount_subtotal: session.amount_subtotal,
      shipping_cost: session.shipping_cost,
      total_details: session.total_details,
      currency: session.currency,
      line_items: session.line_items?.data || [],
      shipping: checkoutShippingDetails(session),
      metadata: session.metadata,
    });
  } catch (err) {
    console.error('Error retrieving session:', err);
    res.status(500).json({ error: 'Failed to retrieve session.' });
  }
});

// ─── STRIPE WEBHOOK HANDLER ──────────────────────────────────────────────────
async function handleWebhook(req, res) {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET is not set');
    return res.status(500).json({ error: 'Webhook secret not configured.' });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: `Webhook error: ${err.message}` });
  }

  console.log(`Received Stripe event: ${event.type}`);

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        await handleCheckoutCompleted(session, event.created);
        break;
      }
      case 'checkout.session.expired': {
        console.log(`Checkout session expired: ${event.data.object.id}`);
        break;
      }
      case 'payment_intent.succeeded': {
        const pi = event.data.object;
        console.log(`Payment succeeded: ${pi.id} — $${(pi.amount_received / 100).toFixed(2)}`);
        break;
      }
      case 'payment_intent.payment_failed': {
        const pi = event.data.object;
        console.log(`Payment failed: ${pi.id} — ${pi.last_payment_error?.message || 'Unknown reason'}`);
        break;
      }
      case 'charge.refunded': {
        console.log(`Refund processed for charge: ${event.data.object.id}`);
        break;
      }
      case 'charge.dispute.created': {
        console.log(`Dispute opened: ${event.data.object.charge} — reason: ${event.data.object.reason}`);
        break;
      }
      default:
        console.log(`Unhandled event type: ${event.type}`);
    }
  } catch (handlerErr) {
    console.error(`Error handling event ${event.type}:`, handlerErr.message);
    return res.status(500).json({ error: 'Order processing failed; Stripe may retry.' });
  }

  res.json({ received: true });
}

// ─── CHECKOUT COMPLETED ───────────────────────────────────────────────────────
const NONI_SACHET_PRODUCT_ID = 'prod_VjiDgZQH9JtmNJ';
const NONI_BOTTLE_PRODUCT_ID = 'prod_VA75dBqIeFy13i';
function orderProductId(item) {
  const product = item.price?.product;
  return typeof product === 'string' ? product : product?.id;
}
function orderLineSnapshot(item) {
  const id = orderProductId(item);
  const product = typeof item.price?.product === 'object' ? item.price.product : null;
  const sachets = id === NONI_SACHET_PRODUCT_ID;
  const bottle = id === NONI_BOTTLE_PRODUCT_ID;
  const quantity = item.quantity;
  const retail = sachets ? 10000 : bottle ? 5500 : null;
  return {
    stripe_line_item_id: item.id || null, stripe_product_id: id || null,
    stripe_price_id: item.price?.id || null,
    product_name: product?.name || item.description || 'Product',
    sku: sachets ? 'NONI-ORIGINAL-SACHETS-30' : product?.metadata?.sku || null,
    package: sachets ? 'Box of 30 × 2 fl oz sachets' : bottle ? 'Bottle' : null,
    quantity, quantity_unit: sachets ? 'box' : bottle ? 'bottle' : 'unit',
    units_per_package: sachets ? 30 : null, total_sachets: sachets ? quantity * 30 : null,
    retail_unit_cents: retail,
    stripe_unit_amount_cents: item.price?.unit_amount ?? null,
    amount_subtotal_cents: item.amount_subtotal ?? null,
    amount_discount_cents: item.amount_discount ?? null,
    amount_tax_cents: item.amount_tax ?? null,
    amount_total_cents: item.amount_total ?? null,
    effective_discount_cents: retail !== null && Number.isInteger(item.amount_total) && Number.isInteger(item.amount_tax)
      ? retail * quantity - (item.amount_total - item.amount_tax) : null,
    currency: item.currency || item.price?.currency || 'usd',
  };
}
function orderSachetLabel(item) {
  if (orderProductId(item) !== NONI_SACHET_PRODUCT_ID) return '';
  return ' — Box of 30 × 2 fl oz sachets · SKU NONI-ORIGINAL-SACHETS-30';
}
function orderQuantityLabel(item) {
  const n = item.quantity;
  return orderProductId(item) === NONI_SACHET_PRODUCT_ID
    ? n + (n === 1 ? ' box' : ' boxes') + ' (' + n * 30 + ' sachets)' : String(n);
}
async function recordPaidPurchase(fullSession, session, lineItems, paidAt, shipping, attribution) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(JSON.stringify({event:'crm_purchase_not_configured',sessionId:session.id}));
    return; // Do not suppress existing fulfillment emails if CRM credentials are absent.
  }
  const metadata = {...session.metadata,...fullSession.metadata};
  const details = fullSession.customer_details || session.customer_details || {};
  const [firstName = '', ...lastParts] = (details.name || '').trim().split(/\s+/);
  const customer = fullSession.customer || session.customer;
  const utm = checkoutCampaignMetadata(metadata);
  for (const field of ['source','discount_code_entered','promo_code','partner_group','partner_code','holiday_offer','holiday_savings_cents','nonholiday_discount_cents']) {
    if (typeof metadata[field] === 'string' && metadata[field]) utm[field] = metadata[field];
  }
  const payload = {
    p_session_id: session.id, p_email: details.email || session.customer_email || '',
    p_first_name: metadata.customer_first_name || firstName,
    p_last_name: metadata.customer_last_name || lastParts.join(' '),
    p_phone: metadata.customer_phone || details.phone || '',
    p_shipping: metadata.fulfillment_type === 'local_delivery' ? {fulfillment_type:'local_delivery',address:metadata.delivery_address || ''} : shipping || null,
    p_utm: {...utm,...attribution},
    p_purchased_at: new Date((paidAt || fullSession.created || session.created) * 1000).toISOString(),
    p_amount: fullSession.amount_total ?? session.amount_total,
    p_currency: fullSession.currency || session.currency || 'usd',
    p_customer_id: typeof customer === 'string' ? customer : customer?.id || null,
    p_line_items: lineItems.map(orderLineSnapshot),
  };
  const result = await fetch(url.replace(/\/$/,'') + '/rest/v1/rpc/record_stripe_paid_purchase', {
    method:'POST', headers:{apikey:key,...(key.startsWith('sb_secret_') ? {} : {Authorization:'Bearer '+key}),'Content-Type':'application/json'},
    body:JSON.stringify(payload), signal:AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new Error('CRM purchase write failed: HTTP ' + result.status);
  console.info(JSON.stringify({event:'crm_purchase_recorded',sessionId:session.id}));
}
async function handleCheckoutCompleted(session, paidAt) {
  console.log('=== NEW ORDER ===');
  console.log('Session:', session.id);
  console.log('Customer:', session.customer_details?.email);
  console.log('Total:', `$${((session.amount_total || 0) / 100).toFixed(2)}`);

  if (session.payment_status !== 'paid') {
    console.log('Payment not yet confirmed — skipping order processing');
    return;
  }

  const fullSession = await stripe.checkout.sessions.retrieve(session.id, {
    expand: ['line_items', 'line_items.data.price.product'],
  });

  let lineItems = fullSession.line_items?.data || [];
  if (fullSession.line_items?.has_more || !lineItems.length) {
    lineItems = [];
    for await (const item of stripe.checkout.sessions.listLineItems(session.id, {limit:100,expand:['data.price.product']})) lineItems.push(item);
  }
  if (!lineItems.length) throw new Error('Paid checkout has no line items');
  const customerName = session.customer_details?.name || 'Customer';
  const customerEmail = session.customer_details?.email || '';
  const fulfillment = session.metadata?.fulfillment_type || 'ship';
  const shipping = checkoutShippingDetails(fullSession) || checkoutShippingDetails(session);
  const orderTotal = ((session.amount_total || 0) / 100).toFixed(2);
  const orderNotes = session.metadata?.order_notes || '';
  const phone = session.metadata?.customer_phone || '';
  const attribution = {
    promo_code: fullSession.metadata?.promo_code || session.metadata?.promo_code || '',
    partner_group: fullSession.metadata?.partner_group || session.metadata?.partner_group || '',
    partner_code: fullSession.metadata?.partner_code || session.metadata?.partner_code || '',
  };
  console.info(JSON.stringify({ event: 'paid_order_attribution', sessionId: session.id, ...attribution }));
  await recordPaidPurchase(fullSession, session, lineItems, paidAt, shipping, attribution);
  const holidayOrder = (fullSession.metadata?.holiday_offer || session.metadata?.holiday_offer) === HOLIDAY_COUPON_ID;
  const holidayItemLabel = item => {
    const product = item.price?.product;
    const productId = typeof product === 'string' ? product : product?.id;
    return holidayOrder && productId === SLENDERIIZ_PRODUCT_ID ? ' (Holiday Special: $99 each)' : '';
  };

  // Include component quantities on order notifications without changing payment totals.
  const bundleLabel = item => {
    const product = item.price?.product;
    const id = typeof product === 'string' ? product : product?.id;
    if (id !== 'prod_VjOZLppSaQyoCR') return '';
    const n = item.quantity;
    return ` (includes ${n}× Vináli, ${n}× MagniCal-D, ${n}× Optimal-V, ${n}× Optimal-M)`;
  };
  // Build items list
  const itemsText = lineItems.map(item => {
    const name = typeof item.price?.product === 'object' ? item.price.product.name : 'Product';
    const qty = orderQuantityLabel(item);
    const amount = ((item.amount_total || 0) / 100).toFixed(2);
    return `${name}${holidayItemLabel(item)}${bundleLabel(item)}${orderSachetLabel(item)} × ${qty} — ${amount}`;
  }).join('\n');

  const itemsHtml = lineItems.map(item => {
    const name = typeof item.price?.product === 'object' ? item.price.product.name : 'Product';
    const qty = orderQuantityLabel(item);
    const amount = ((item.amount_total || 0) / 100).toFixed(2);
    return `<tr>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;">${name}${holidayItemLabel(item)}${bundleLabel(item)}${orderSachetLabel(item)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${qty}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;">$${amount}</td>
    </tr>`;
  }).join('');

  // Shipping address
  const addr = shipping?.address;
  const addressText = fulfillment === 'local_delivery'
    ? 'FREE LOCAL DELIVERY — ' + (session.metadata?.delivery_address || 'Address missing')
    : addr
      ? `${addr.line1}${addr.line2 ? ', ' + addr.line2 : ''}, ${addr.city}, ${addr.state} ${addr.postal_code}`
      : 'Address not provided';

  console.log('Items:', itemsText);
  console.log('Fulfillment:', fulfillment);
  console.log('Address:', addressText);

  // ─── SEND ORDER NOTIFICATION EMAIL TO BRANDON ────────────────────────────
  if (resend) {
    try {
      await resend.emails.send({
        from: 'orders@1010andhealthy.com',
        to: '1010andhealthy@gmail.com',
        subject: `🛒 New Order — ${customerName} — $${orderTotal}`,
        html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
  <div style="max-width:600px;margin:30px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">

    <!-- Header -->
    <div style="background:#336E42;padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">🛒 New Order Received</h1>
      <p style="color:#85C879;margin:4px 0 0;font-size:14px;">10:10 and Healthy</p>
    </div>

    <!-- Order Summary -->
    <div style="padding:24px 30px;">
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
        <tr style="background:#f0f9f1;">
          <th style="padding:10px 12px;text-align:left;font-size:12px;color:#336E42;text-transform:uppercase;letter-spacing:1px;">Product</th>
          <th style="padding:10px 12px;text-align:center;font-size:12px;color:#336E42;text-transform:uppercase;letter-spacing:1px;">Qty</th>
          <th style="padding:10px 12px;text-align:right;font-size:12px;color:#336E42;text-transform:uppercase;letter-spacing:1px;">Amount</th>
        </tr>
        ${itemsHtml}
        <tr>
          <td colspan="2" style="padding:12px;text-align:right;font-weight:bold;font-size:15px;">Total</td>
          <td style="padding:12px;text-align:right;font-weight:bold;font-size:15px;color:#336E42;">$${orderTotal}</td>
        </tr>
      </table>

      <!-- Customer Info -->
      <div style="background:#f7f7f7;border-radius:8px;padding:16px 20px;margin-bottom:16px;">
        <h3 style="margin:0 0 12px;font-size:14px;color:#333;text-transform:uppercase;letter-spacing:1px;">Customer</h3>
        <p style="margin:4px 0;font-size:14px;color:#444;"><strong>Name:</strong> ${customerName}</p>
        <p style="margin:4px 0;font-size:14px;color:#444;"><strong>Email:</strong> <a href="mailto:${customerEmail}" style="color:#336E42;">${customerEmail}</a></p>
        ${phone ? `<p style="margin:4px 0;font-size:14px;color:#444;"><strong>Phone:</strong> ${phone}</p>` : ''}
      </div>

      <!-- Fulfillment -->
      <div style="background:#f7f7f7;border-radius:8px;padding:16px 20px;margin-bottom:16px;">
        <h3 style="margin:0 0 12px;font-size:14px;color:#333;text-transform:uppercase;letter-spacing:1px;">
          ${fulfillment === 'local_delivery' ? '🚗 Local Delivery' : '🚚 Ship To'}
        </h3>
        <p style="margin:4px 0;font-size:14px;color:#444;">${addressText}</p>
      </div>

      ${orderNotes ? `
      <div style="background:#fff8e1;border-radius:8px;padding:16px 20px;margin-bottom:16px;border-left:4px solid #ffc107;">
        <h3 style="margin:0 0 8px;font-size:14px;color:#333;">📝 Order Notes</h3>
        <p style="margin:0;font-size:14px;color:#444;">${orderNotes}</p>
      </div>` : ''}

      <!-- Partner attribution, also retained in Stripe session / PaymentIntent -->
      ${attribution.partner_group ? `<div style="background:#f0f9f1;border-radius:8px;padding:12px 20px;margin-bottom:16px;"><strong>Partner:</strong> ${attribution.partner_group}<br><strong>Code:</strong> ${attribution.partner_code || attribution.promo_code}</div>` : ''}

      <!-- Stripe Link -->
      <div style="text-align:center;margin-top:24px;">
        <a href="https://dashboard.stripe.com/payments/${session.payment_intent}"
           style="display:inline-block;background:#336E42;color:#fff;padding:12px 28px;border-radius:50px;text-decoration:none;font-weight:bold;font-size:14px;">
          View in Stripe Dashboard →
        </a>
      </div>
    </div>

    <!-- Footer -->
    <div style="background:#f0f9f1;padding:16px 30px;text-align:center;">
      <p style="margin:0;font-size:12px;color:#666;">10:10 and Healthy · Brandon Mullen · Lafayette, IN</p>
      <p style="margin:4px 0 0;font-size:12px;color:#999;">Because Food Is Medicine</p>
    </div>
  </div>
</body>
</html>`,
      });
      console.log('✅ Order notification email sent to 1010andhealthy@gmail.com');
    } catch (emailErr) {
      console.error('Failed to send order notification email:', emailErr.message);
    }

    // ─── SEND CONFIRMATION EMAIL TO CUSTOMER ───────────────────────────────
    if (customerEmail) {
      try {
        await resend.emails.send({
          from: 'orders@1010andhealthy.com',
          to: customerEmail,
          subject: `Your 10:10 and Healthy order is confirmed! 🌿`,
          html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
  <div style="max-width:600px;margin:30px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">

    <div style="background:#336E42;padding:24px 30px;text-align:center;">
      <h1 style="color:#fff;margin:0;font-size:24px;">Order Confirmed! ✅</h1>
      <p style="color:#85C879;margin:8px 0 0;font-size:15px;">Thank you for your order, ${customerName.split(' ')[0]}!</p>
    </div>

    <div style="padding:24px 30px;">
      <p style="font-size:15px;color:#444;line-height:1.6;">
        Your order has been received and I'm getting it ready for you.
        I'll send you tracking information as soon as your order ships.
      </p>

      <table style="width:100%;border-collapse:collapse;margin:20px 0;">
        <tr style="background:#f0f9f1;">
          <th style="padding:10px 12px;text-align:left;font-size:12px;color:#336E42;text-transform:uppercase;">Product</th>
          <th style="padding:10px 12px;text-align:center;font-size:12px;color:#336E42;text-transform:uppercase;">Qty</th>
          <th style="padding:10px 12px;text-align:right;font-size:12px;color:#336E42;text-transform:uppercase;">Amount</th>
        </tr>
        ${itemsHtml}
        <tr>
          <td colspan="2" style="padding:12px;text-align:right;font-weight:bold;">Total</td>
          <td style="padding:12px;text-align:right;font-weight:bold;color:#336E42;">$${orderTotal}</td>
        </tr>
      </table>

      <div style="background:#f7f7f7;border-radius:8px;padding:16px 20px;margin-bottom:20px;">
        <h3 style="margin:0 0 8px;font-size:14px;color:#333;">
          ${fulfillment === 'local_delivery' ? '🚗 Local Delivery Details' : '🚚 Shipping To'}
        </h3>
        <p style="margin:0;font-size:14px;color:#444;">${addressText}</p>
        ${fulfillment === 'local_delivery'
          ? '<p style="margin:8px 0 0;font-size:13px;color:#666;">Brandon will contact you to arrange delivery.</p>'
          : '<p style="margin:8px 0 0;font-size:13px;color:#666;">Orders typically ship within 1–3 business days. You\'ll receive tracking info by email.</p>'
        }
      </div>

      <div style="text-align:center;background:#f0f9f1;border-radius:8px;padding:20px;">
        <p style="font-size:14px;color:#444;margin:0 0 12px;">Questions about your order?</p>
        <a href="sms:8152161946" style="display:inline-block;background:#336E42;color:#fff;padding:10px 24px;border-radius:50px;text-decoration:none;font-weight:bold;font-size:14px;margin:0 6px;">
          💬 Text Brandon
        </a>
        <a href="mailto:1010andhealthy@gmail.com" style="display:inline-block;border:2px solid #336E42;color:#336E42;padding:10px 24px;border-radius:50px;text-decoration:none;font-weight:bold;font-size:14px;margin:0 6px;">
          📧 Email
        </a>
      </div>
    </div>

    <div style="background:#f0f9f1;padding:16px 30px;text-align:center;">
      <p style="margin:0;font-size:12px;color:#666;">10:10 and Healthy · Brandon Mullen · Lafayette, IN</p>
      <p style="margin:4px 0 0;font-size:12px;color:#999;font-style:italic;">Because Food Is Medicine</p>
    </div>
  </div>
</body>
</html>`,
        });
        console.log(`✅ Order confirmation email sent to ${customerEmail}`);
      } catch (emailErr) {
        console.error('Failed to send customer confirmation email:', emailErr.message);
      }
    }
  } else {
    console.warn('⚠️ RESEND_API_KEY not set — email notifications are disabled');
  }

  console.log('=== ORDER PROCESSING COMPLETE ===');
}

// ─── START SERVER ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`10:10 and Healthy API running on port ${PORT}`);
  if (!process.env.STRIPE_SECRET_KEY) console.warn('⚠️  STRIPE_SECRET_KEY not set');
  if (!process.env.STRIPE_WEBHOOK_SECRET) console.warn('⚠️  STRIPE_WEBHOOK_SECRET not set');
  if (!process.env.RESEND_API_KEY) console.warn('⚠️  RESEND_API_KEY not set — email notifications disabled');
});
