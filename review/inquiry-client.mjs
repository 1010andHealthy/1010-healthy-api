// One instance per mounted form. Supply a mock transport in preview.
// There is deliberately no default destination, persistent queue or fallback.
const channels = new Set(['social','search','qr_code','email_newsletter','direct','other']);
const clean = x => typeof x === 'string' ? x.trim() : '';
function project(form, input) {
  const value = {form, first_name:clean(input.first_name)};
  if (channels.has(input.channel)) value.channel = input.channel;
  const email = clean(input.email).toLowerCase();
  if (email) value.email = email;
  if (!value.first_name || (form !== 'order-text' && !email)) return null;
  if (form === 'contact' || form === 'order-text') {
    if (clean(input.phone)) value.phone = clean(input.phone);
    if (form === 'contact') {
      value.topic = clean(input.topic);
      value.message = clean(input.message);
      if (!value.topic || !value.message) return null;
    } else {
      value.fulfillment = clean(input.fulfillment);
      if (!value.phone || !value.fulfillment || !Array.isArray(input.items) || !input.items.length) return null;
      value.items = input.items.map(item => ({priceId:clean(item?.priceId),
        quantity:Number.isInteger(item?.quantity) ? item.quantity : null}));
    }
  }
  return JSON.stringify(value);
}
export function createInquiry(form, transport, timeoutMs = 8000) {
  if (!['start','shop-quiz','contact','order-text'].includes(form) ||
      typeof transport !== 'function') throw new Error('Invalid inquiry configuration');
  let previous, id, pending, received = false;
  async function send(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await transport('/api/site-inquiry', {
        method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit',
        redirect:'error', referrerPolicy:'no-referrer', cache:'no-store', body, signal:controller.signal
      });
      if (response.status === 202 && (await response.json())?.status === 'received') {
        received = true;
        return 'received';
      }
      if (response.status === 429) return 'limited';
      if ([400,413,415].includes(response.status)) return 'invalid';
      if (response.status === 409) return 'conflict';
      return 'unconfirmed';
    } catch { return 'unconfirmed'; }
    finally { clearTimeout(timer); }
  }
  return {
    submit(input) {
      const next = project(form, input || {});
      if (!next) return Promise.resolve('incomplete');
      if (pending) return next === previous ? pending : Promise.resolve('busy');
      if (next !== previous) {
        id = crypto.randomUUID();
        previous = next;
        received = false;
      }
      if (received) return Promise.resolve('already-received');
      pending = send(JSON.stringify({...JSON.parse(next),request_id:id})).finally(() => {pending = null;});
      return pending;
    },
    reset() {
      if (pending) return false;
      previous = id = undefined;
      received = false;
      return true;
    }
  };
}
