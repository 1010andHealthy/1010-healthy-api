"""Run from repo root with PGlite, Python Playwright, and Chromium installed."""
import os
import subprocess
from playwright.sync_api import sync_playwright

proc = subprocess.Popen(['node', 'review/inquiry-loopback.mjs'], stdin=subprocess.PIPE,
                        stdout=subprocess.PIPE, text=True)
try:
    for line in proc.stdout:
        if line.startswith('READY '):
            port = int(line.split()[1])
            break
    else:
        raise RuntimeError('Local API failed to start')
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), headless=True)
        page = browser.new_page(viewport={'width':390, 'height':844}, is_mobile=True)
        page.goto('http://localhost:3000/?email=discard#private')
        print(page.evaluate("""async port => {
          const {createInquiry} = await import('/client.mjs');
          const check = (ok,name) => { if(!ok) throw Error(name) };
          const requests=[];
          const transport=(path,options)=>{
            check(path==='/api/site-inquiry' && options.referrerPolicy==='no-referrer' &&
              options.credentials==='omit','transport');
            check(!options.body.includes('PRIVATE'),'unexpected private field');
            requests.push(options.body);
            return fetch('http://127.0.0.1:'+port+path,options);
          };
          const data={first_name:'Demo',email:'demo@example.org',goal:'PRIVATE',
            tags:['PRIVATE'],notes:'PRIVATE',marketing_consent:true,phone:'3175550100',
            landing_page:location.href,channel:'PRIVATE'};
          const quiz=createInquiry('start',transport);
          check(await quiz.submit({})==='incomplete' && !requests.length,'optional capture');
          const first=quiz.submit(data);
          check(first===quiz.submit(data),'double click');
          check(await quiz.submit({...data,first_name:'Changed'})==='busy','in flight');
          check(await first==='unconfirmed','lost response');
          check(await quiz.submit(data)==='received','retry');
          check(requests.length===2 && requests[0]===requests[1],'retry id');
          check(await quiz.submit(data)==='already-received' && requests.length===2,'repeat');
          check(await createInquiry('shop-quiz',transport).submit(data)==='received','shop');
          for(const body of [requests[0],requests[2]]) check(
            Object.keys(JSON.parse(body)).sort().join(',')==='email,first_name,form,request_id','quiz fields');
          const contact=createInquiry('contact',transport);
          check(await contact.submit({...data,topic:'general',message:'Test'})==='received','contact');
          check(await createInquiry('order-text',transport).submit({...data,fulfillment:'shipping',
            items:[{priceId:'price_1UiEnWGaIkBjCnN2aBbbSanB',quantity:2,name:'PRIVATE'}]})==='received','order');
          check(await quiz.submit({...data,email:'blocked@example.org'})==='unconfirmed','restricted');
          check(JSON.parse(requests[5]).request_id!==JSON.parse(requests[0]).request_id,'changed id');
          for (const [code,status] of [[200,'unconfirmed'],[202,'unconfirmed'],[409,'conflict'],[429,'limited'],[413,'invalid']])
            check(await createInquiry('start',async()=>new Response('{}',{status:code})).submit(data)===status,'status '+code);
          const slow=(_,opts)=>new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error())));
          check(await createInquiry('start',slow,25).submit(data)==='unconfirmed','timeout');
          check(!localStorage.length && !sessionStorage.length,'storage');
          return 'PASS browser cross-origin requests, four forms, privacy, retries, errors and timeout';
        }""", port))
        browser.close()
    out, _ = proc.communicate('done\n',timeout=10)
    print(out)
    assert proc.returncode == 0 and 'PASS four distinct inquiries' in out
finally:
    if proc.poll() is None:
        proc.kill()
        proc.wait()
