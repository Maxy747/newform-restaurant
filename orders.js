import {supabase as defaultSupabase,isSupabaseConfigured as defaultConfigured} from './supabaseClient.js';
import {escapeHTML as e,money,statusLabel as label,hasDeliveryDetails,cashOption,stepTimes,trackingCopy,orderNumber,orderRef,shopStatus,deliveryEta} from './oms-policy.js';
import {straightMetres} from './supabase/functions/_shared/delivery.js';
import {createOmsApi} from './oms-client.js';
import logoSrc from './assets/newform-logo-splash.webp';

export function createOrdering({getSession,getCart,totals,toast,onPlaced,closeAll,onStaffChange=()=>{},supabase=defaultSupabase,isSupabaseConfigured=defaultConfigured}) {
 let role='customer',profile=null,channel=null,poll=null,detailId=null,detailVersion=0;
 let config={payments:false,testMode:true},placing=false,paying=false,addressEditing=false,staffLoginRedirect=false;
 let historyPage=0,realtimeTimer,liveMapEl=null;
 // The order whose "Cancel this order?" question is open; kept here so the 10-second refresh doesn't close it.
 let askingCancel=null;
 // Opened from a "reset your password" email: resetting shows the new-password form, linkExpired asks for a new link.
 let resetting=false,linkExpired=false;
 const lastStatus=new Map();
 // deliveryPin is where the rider goes (a map pin); deliveryQuote is the server's road-distance fee for it.
 let deliveryQuote=null,quoteVersion=0,deliveryPin=null,lastPin=null;
 // outOfRange = {text} while the chosen spot is beyond the delivery range; the checkout card says so.
 let outOfRange=null;
 const $=id=>document.getElementById(id);
 const active=id=>$(id)?.classList.contains('active');
 const receiptKey='newform_order_receipts_v1',pendingKey='newform_pending_checkout_v1';
 const readJSON=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))||fallback;}catch{return fallback;}};
 const receipts=()=>readJSON(receiptKey,[]).filter(x=>x.id&&x.token).slice(0,20);
 const tokenFor=id=>receipts().find(x=>x.id===id)?.token;
 const showModal=id=>{closeAll();$('overlay').classList.add('active');$(id).classList.add('active');};
 const staff=()=>['admin','staff','kitchen','delivery'].includes(role);
 const api=createOmsApi(supabase,isSupabaseConfigured);
 // Open/closed = opening hours (or the admin's override), re-checked every minute; the server enforces it too.
 const shop=()=>shopStatus(config.orderingMode||'auto');
 // Delivery range and price per km set by the admin (Settings → Delivery range and price).
 const deliveryKm=()=>Number(config.deliveryMaxKm)||6,deliveryRate=()=>Number(config.deliveryPerKm??20);
 const syncDeliveryText=()=>{
  document.querySelectorAll('[data-delivery-km]').forEach(el=>{el.textContent=String(deliveryKm());});
  document.querySelectorAll('[data-delivery-rate]').forEach(el=>{el.textContent=String(deliveryRate());});
 };
 // The map picker (and Leaflet) load only when someone opens it.
 const pinPicker=()=>import('./delivery-map.js');
 let shopOpen=null;
 function syncShop() {
  const status=shop();
  if(status.open!==shopOpen){shopOpen=status.open;window.dispatchEvent(new CustomEvent('shopstatus',{detail:status}));}
  if(!placing){const button=$('placeOrderBtn');if(button){button.disabled=!status.open;button.innerHTML=status.open?'<i class="fa-solid fa-bag-shopping"></i> PLACE ORDER':status.button;}}
 }
 const run=fn=>async event=>{
  const button=event?.currentTarget; if(button?.disabled)return;
  if(button)button.disabled=true;
  try{await fn(event);}catch(error){if(!error.shown)toast(error.message,'error');}finally{if(button)button.disabled=false;}
 };
 function updateCheckout() {
  // Admin can pause home delivery; the server rejects delivery orders while it is off.
  const deliveryOff=config.deliveryEnabled===false,deliveryOption=$('orderType').querySelector('option[value="delivery"]');
  deliveryOption.disabled=deliveryOff;deliveryOption.textContent=deliveryOff?'Delivery (paused)':'Delivery';
  if(deliveryOff&&$('orderType').value==='delivery'){$('orderType').value='takeaway';quoteVersion++;}
  $('deliveryUnavailable').hidden=!deliveryOff;
  const kind=$('orderType').value;
  $('deliveryLocation').hidden=kind!=='delivery';
  if(deliveryQuote && (Date.parse(deliveryQuote.expires_at)<=Date.now() || deliveryQuote.distance_m>deliveryKm()*1000))deliveryQuote=null;
  const deliveryFee=kind==='delivery'?(deliveryQuote?.fee??0):0;
  // The per-km fee is only known once the address is checked; until then say so instead of guessing.
  $('cartTotal').textContent=money(totals().total+Number(deliveryFee))+(kind==='delivery'&&!deliveryQuote?' + delivery':'');
  $('deliveryQuoteStatus').textContent=deliveryQuote?`Delivery ₹${Number(deliveryQuote.fee)} · ${(deliveryQuote.distance_m/1000).toFixed(1)} km`:`Delivery ₹${deliveryRate()} per km`;
  $('deliveryPinNote').textContent=deliveryQuote?'Pin set on the map':deliveryPin?'Pin saved · fee is worked out when you order':`Within ${deliveryKm()} km by road · set your pin on the map`;
  $('setDeliveryPin').innerHTML=deliveryPin||deliveryQuote?'<i class="fa-solid fa-location-dot"></i> Change pin':'<i class="fa-solid fa-location-dot"></i> Set pin';
  // Once a fee is known the privacy note steps aside.
  $('deliveryLocation').classList.toggle('has-quote',Boolean(deliveryQuote));
  // Too far: say so on the card, with a one-tap switch to takeaway, instead of only a toast.
  if(deliveryQuote)outOfRange=null;
  $('deliveryOutOfRange').hidden=!outOfRange;
  $('deliveryOutText').textContent=outOfRange?.text||'';
  $('deliveryLocation').classList.toggle('is-outside',Boolean(outOfRange));
  $('useMyLocation').hidden=Boolean(deliveryQuote||outOfRange);
  if(outOfRange){$('deliveryQuoteStatus').textContent='Outside our delivery area';$('deliveryPinNote').textContent=`We deliver within ${deliveryKm()} km by road`;}
  $('deliveryAddressField').hidden=kind!=='delivery';
  $('tableNumberField').hidden=kind!=='dine_in';
  const summary=Boolean(getSession()&&hasDeliveryDetails(profile,kind)&&!addressEditing);
  $('deliverySummary').hidden=!summary;
  $('deliveryFields').hidden=summary;
  $('saveDeliveryBtn').hidden=!getSession();
  $('deliverySummaryTitle').textContent=kind==='delivery'?'DELIVERING TO':'ORDERING FOR';
  $('deliverySummaryText').textContent=profile?[[profile.full_name,profile.phone].filter(Boolean).join(' · '),kind==='delivery'?profile.default_address?.replace(/\s*,?\s*\n\s*/g,', '):null].filter(Boolean).join('\n'):'';
  const cash=$('codPayment'),option=cashOption(kind,config.codEnabled);
  cash.value=option.value;cash.disabled=!option.enabled;
  cash.closest('.checkout-method').classList.toggle('is-disabled',cash.disabled);
  $('cashMethodText').replaceChildren(option.title,Object.assign(document.createElement('small'),{textContent:option.hint}));
  // Cash (COD or pay at counter) is the only method here unless the admin asks for prepayment. When COD is switched off
  // nothing is selected, and the note says what the customer can do instead.
  const prepay=config.prepayRequired===true;
  if(!prepay)document.querySelectorAll('[name="paymentMethod"]').forEach(input=>{input.checked=input===cash&&!cash.disabled;});
  $('noPayMethod').hidden=prepay||!cash.disabled;
  $('razorpayPayment').disabled=true;
  $('razorpayMethod').hidden=true;
  $('razorpayHint').textContent=config.payments?(config.testMode?'Test mode':'Pay securely'):'Setup pending';
  // Pay before confirming (admin setting): only UPI and online payment; optionally an advance.
  cash.closest('.checkout-method').hidden=prepay;
  $('upiMethod').hidden=!prepay||!config.upiId;
  $('razorpayMethod').hidden=!prepay||!config.payments;
  $('razorpayPayment').disabled=!prepay||!config.payments;
  $('razorpayMethod').classList.toggle('is-disabled',$('razorpayPayment').disabled);
  $('prepayNote').hidden=!prepay;
  if(prepay&&!['upi','razorpay'].includes(document.querySelector('[name="paymentMethod"]:checked')?.value))(config.upiId?$('upiPayment'):$('razorpayPayment')).checked=true;
  const advanceOk=prepay&&config.partialPayment===true&&option.enabled;
  $('payPlan').hidden=!(prepay&&config.partialPayment===true);
  const advanceInput=document.querySelector('[name="payPlan"][value="advance"]');
  advanceInput.disabled=!advanceOk;
  $('advancePlan').classList.toggle('is-disabled',!advanceOk);
  $('advanceAmount').textContent=advanceOk?`${money(Math.ceil(totals().total*(config.advancePercent||50)/100))} (${config.advancePercent||50}%)`:`${config.advancePercent||50}%`;
  $('advanceRest').textContent=kind==='delivery'?(option.enabled?'in cash on delivery':`on delivery (${option.hint.toLowerCase()})`):'at the counter';
  if(!advanceOk)document.querySelector('[name="payPlan"][value="full"]').checked=true;
 }
 function fillCheckout() {
  deliveryQuote=null;outOfRange=null;quoteVersion++;
  deliveryPin=Number.isFinite(profile?.default_lat)&&Number.isFinite(profile?.default_lng)?{lat:profile.default_lat,lng:profile.default_lng}:null;
  $('custName').value=profile?.full_name||'';
  $('custPhone').value=profile?.phone||'';
  $('custAddress').value=profile?.default_address||'';
  addressEditing=false;updateCheckout();
 }
 async function saveProfile(fields) {
  if(!getSession())return;
  if(!fields.full_name.trim()||!/^\+?[0-9 ()-]{8,20}$/.test(fields.phone))throw new Error('Enter your name and a valid phone number.');
  // Never send role in a profile update. Existing admin/employee roles stay intact.
  const id=getSession().user.id;
  const existing=await supabase.from('profiles').select('id').eq('id',id).maybeSingle();
  if(existing.error)throw existing.error;
  const result=existing.data?await supabase.from('profiles').update(fields).eq('id',id):await supabase.from('profiles').insert({id,...fields});
  if(result.error)throw result.error;
  profile={...profile,...fields};
 }
 async function sessionChanged() {
  const user=getSession()?.user;
  profile=null;role='customer';detailId=null;
  if(channel){supabase.removeChannel(channel);channel=null;}
  $('trackingContent').replaceChildren();
  if(user) {
   const result=await supabase.from('profiles').select('full_name,phone,default_address,default_lat,default_lng').eq('id',user.id).maybeSingle();
   if(getSession()?.user.id!==user.id)return;
   profile=result.data;
  }
  try{const next=await api('config');role=next.role;config=next;}catch { /* Site remains browseable if backend isn't deployed. */ }
  syncShop();
  // Staff who just signed in here go straight to the admin console.
  if(staffLoginRedirect&&user){staffLoginRedirect=false;if(staff()){location.assign('admin.html');return;}}
  fillCheckout();
  syncDeliveryText();
  onStaffChange(staff(),config.siteTheme,config.stockTag,config.siteUi,config.splashStyle,config.sitePages);
  if(user)channel=supabase.channel('newform-orders-'+user.id).on('postgres_changes',{event:'*',schema:'public',table:'order_signals'},()=>{
   clearTimeout(realtimeTimer);realtimeTimer=setTimeout(refreshVisible,200);
  }).subscribe();
  if(active('accountModal'))await renderAccount();
  if(active('ordersModal'))await renderOrders().catch(()=>{});
 }
 async function refreshVisible() {
  if(document.hidden)return;
  if(active('cartDrawer')) {
   try {const next=await api('config');config={...config,codEnabled:next.codEnabled,deliveryEnabled:next.deliveryEnabled,orderingMode:next.orderingMode};updateCheckout();syncShop();}catch { /* Server rechecks COD at checkout. */ }
  }
  if(active('trackingModal')&&detailId)await refreshDetail().catch(()=>{});
  if(active('ordersModal')&&getSession())await refreshHistory().catch(()=>{});
 }
 // Road distance (and so the fee) for a pin, from the server. Signed-in customers keep the pin with their address.
 // Marks the pin as too far and shows it on the card; returns an error the caller throws (no extra toast).
 // The far pin becomes the delivery pin, so Place order can't quietly fall back to an older one.
 function tooFar(text,pin){
  outOfRange={text};deliveryQuote=null;deliveryPin=pin;updateCheckout();
  return Object.assign(new Error(text),{shown:true,outOfRange:true});
 }
 async function quotePin(pin){
  const version=++quoteVersion;deliveryQuote=null;lastPin=pin;outOfRange=null;
  // Road distance is never shorter than the straight line, so a pin past the range by air needs no lookup.
  const {pinStatus,outOfRangeText,rangeError}=await pinPicker();
  const straight=pinStatus(pin,deliveryKm());
  if(straight.outside)throw tooFar(outOfRangeText(straight.metres/1000,deliveryKm(),false),pin);
  updateCheckout();
  $('deliveryQuoteStatus').textContent='Checking road distance…';
  let result;
  try { result=await api('delivery_quote',{location:pin}); }
  catch(error){
   if(version!==quoteVersion)throw error;
   const range=rangeError(error.message);
   if(range)throw tooFar(outOfRangeText(range.distanceKm,range.maxKm),pin);
   deliveryQuote=null;updateCheckout();throw error;
  }
  if(version!==quoteVersion)throw new Error('Delivery details changed. Please try again.');
  deliveryPin=pin;deliveryQuote=result.quote;updateCheckout();
  if(getSession()&&(profile?.default_lat!==pin.lat||profile?.default_lng!==pin.lng)){
   const id=getSession().user.id;
   supabase.from('profiles').update({default_lat:pin.lat,default_lng:pin.lng}).eq('id',id).then(({error})=>{if(!error&&profile)profile={...profile,default_lat:pin.lat,default_lng:pin.lng};},()=>{});
  }
  return deliveryQuote;
 }
 // Opens the map; resolves with a quote, or null if the customer closed it.
 async function choosePin(){
  const {pickDeliveryPin}=await pinPicker();
  const pin=await pickDeliveryPin({start:lastPin||deliveryPin,maxKm:deliveryKm()});
  if(!pin)return null;
  return quotePin(pin);
 }
 // One tap: GPS, then the road distance and fee. A rough fix (indoors) opens the map there to nudge the pin.
 async function useMyLocation(){
  const {currentLocation,pickDeliveryPin,pinStatus}=await pinPicker();
  const button=$('useMyLocation'),idle=button.innerHTML;
  button.innerHTML='<i class="fa-solid fa-location-crosshairs"></i> Finding your location…';
  let spot;
  try{spot=await currentLocation();}
  catch(error){toast(error.message,'error');return choosePin();}
  finally{button.innerHTML=idle;}
  const pin={lat:spot.lat,lng:spot.lng};
  // Out of range even at the near edge of the GPS circle: say so straight away (quotePin does), no map.
  // Otherwise a rough fix (indoors, or a laptop locating by wifi) opens the map to put the pin on the gate.
  const fuzz=Number.isFinite(spot.accuracy)?spot.accuracy:Infinity;
  const {metres,outside}=pinStatus(pin,deliveryKm()),clearlyOutside=metres-fuzz>deliveryKm()*1000;
  // Near the edge, GPS error decides in or out, so the customer places the pin on the map themselves.
  if((fuzz>100||outside)&&!clearlyOutside){
   const nudged=await pickDeliveryPin({start:pin,maxKm:deliveryKm(),hint:fuzz>100?`Your location is only accurate to ${Number.isFinite(fuzz)?`about ${Math.round(fuzz)} m`:'a rough area'}. Move the map so the pin sits on your gate.`:'You are close to the edge of our delivery area. Move the map so the pin sits exactly on your gate.'});
   if(!nudged){lastPin=pin;return null;}
   return quotePin(nudged);
  }
  return quotePin(pin);
 }
 function init() {
  $('orderType').onchange=()=>{quoteVersion++;if($('orderType').value!=='delivery')outOfRange=null;updateCheckout();};
  // Hours tick over on their own; the admin override is re-read every couple of minutes.
  setInterval(syncShop,30000);
  setInterval(async()=>{if(document.hidden)return;try{const next=await api('config');config={...config,orderingMode:next.orderingMode};syncShop();}catch { /* keep last known */ }},120000);
  syncShop();
  $('setDeliveryPin').onclick=run(choosePin);
  $('useMyLocation').onclick=run(useMyLocation);
  $('switchToTakeaway').onclick=()=>{$('orderType').value='takeaway';outOfRange=null;quoteVersion++;updateCheckout();toast('Switched to takeaway. Collect your order at the restaurant.');};
  $('changeAddressBtn').onclick=()=>{addressEditing=true;updateCheckout();$('custName').focus();};
  $('saveDeliveryBtn').onclick=run(async()=>{
   const fields={full_name:$('custName').value.trim(),phone:$('custPhone').value.trim(),default_address:$('custAddress').value.trim()};
   if($('orderType').value==='delivery'&&!fields.default_address)throw new Error('Enter your delivery address.');
   await saveProfile(fields);addressEditing=false;updateCheckout();toast('Delivery details saved.');
  });
  $('closeTrackingBtn').onclick=closeTracking;
  poll=setInterval(refreshVisible,10000);
  document.addEventListener('visibilitychange',refreshVisible);
  window.addEventListener('online',refreshVisible);
  updateCheckout();
 }
 async function renderAccount() {
  const content=$('accountContent');
  if(!isSupabaseConfigured){content.textContent='Account service is not configured yet.';return;}
  const user=getSession()?.user;
  if(user&&resetting){renderNewPassword(user);return;}
  if(!user)resetting=false;
  if(!user&&linkExpired){renderForgotPassword();return;}
  if(!user) {
   content.innerHTML=`<div class="acct">
    <div class="acct-welcome"><img src="${logoSrc}" alt="" width="52" height="52"><div><h3>Welcome to NEWFORM</h3><p>Sign in to save your address and see every order. Ordering as a guest works too.</p></div></div>
    <form id="accountSignInForm" class="acct-form" novalidate>
     <label>Email<input id="accountEmail" class="form-control" type="email" autocomplete="email" placeholder="you@example.com"></label>
     <label>Password<input id="accountPassword" class="form-control" type="password" autocomplete="current-password" placeholder="Password"></label>
     <button id="accountForgot" type="button" class="acct-link acct-forgot">Forgot password?</button>
     <button id="accountSignIn" type="submit" class="btn-minimal btn-primary-minimal acct-wide">SIGN IN</button>
     <p class="acct-switch">New here? <button id="accountSignUp" type="button" class="acct-link">Create an account</button></p>
     <p id="authStatus" class="acct-status" role="status"></p>
    </form>
   </div>`;
   $('accountSignInForm').onsubmit=event=>{event.preventDefault();run(()=>authenticate(false))({currentTarget:$('accountSignIn')});};
   $('accountForgot').onclick=renderForgotPassword;
   $('accountSignUp').onclick=renderRegistration;return;
  }
  const displayName=profile?.full_name||user.email.split('@')[0];
  content.innerHTML=`<div class="acct">
   <div class="acct-profile"><span class="acct-avatar" aria-hidden="true">${e(displayName.trim().charAt(0).toUpperCase())}</span><div class="acct-who"><strong>${e(displayName)}</strong><small>${e(user.email)}${profile?.phone?' · '+e(profile.phone):''}</small></div><button id="accountSignOut" type="button" class="acct-icon-btn" title="Sign out" aria-label="Sign out"><i class="fa-solid fa-right-from-bracket"></i></button></div>
   ${staff()?'<a href="admin.html" class="btn-minimal btn-primary-minimal acct-wide"><i class="fa-solid fa-gauge"></i> OPEN RESTAURANT ADMIN</a>':''}
   <section class="acct-panel">
    <div class="acct-form">
     <label>Name<input id="profileName" class="form-control" autocomplete="name" maxlength="100" value="${e(profile?.full_name)}"></label>
     <label>Phone<input id="profilePhone" type="tel" class="form-control" autocomplete="tel" maxlength="20" value="${e(profile?.phone)}"></label>
     <label>Delivery address<textarea id="profileAddress" class="form-control" rows="3" autocomplete="street-address" maxlength="500">${e(profile?.default_address)}</textarea></label>
     <button id="saveProfile" type="button" class="btn-minimal btn-primary-minimal acct-wide">SAVE DETAILS</button>
    </div>
   </section>
  </div>`;
  $('saveProfile').onclick=run(async()=>{await saveProfile({full_name:$('profileName').value.trim(),phone:$('profilePhone').value.trim(),default_address:$('profileAddress').value.trim()});fillCheckout();toast('Details saved.');});
  $('accountSignOut').onclick=run(async()=>{await supabase.auth.signOut({scope:'local'});closeAll();});
 }
 // The Orders sheet (menu): the account's orders when signed in, otherwise the ones placed on this device.
 async function renderOrders() {
  const content=$('ordersContent');
  if(!isSupabaseConfigured){content.textContent='Ordering is not configured yet.';return;}
  if(!getSession()?.user){content.innerHTML='<div id="guestHistory" class="acct-orders"></div>';renderGuestHistory();return;}
  content.innerHTML=`<div class="acct">
   <section class="acct-panel">
    <div id="accountHistory" class="acct-orders" aria-live="polite"><p class="acct-empty">Loading your orders…</p></div>
    <div class="acct-pager"><button id="historyPrev" type="button" class="acct-link">← Newer</button><button id="historyNext" type="button" class="acct-link">Older →</button></div>
    <div class="acct-block acct-guest" hidden><h4>Also on this device</h4><div id="guestHistory" class="acct-orders"></div></div>
   </section>
  </div>`;
  $('historyPrev').onclick=run(async()=>{historyPage=Math.max(0,historyPage-1);await refreshHistory();});
  $('historyNext').onclick=run(async()=>{historyPage++;await refreshHistory();});
  renderGuestHistory();await refreshHistory();
 }
 function renderRegistration() {
  const email=$('accountEmail')?.value || '';
  $('accountContent').innerHTML=`<form id="registrationForm" class="acct acct-form registration-screen">
   <button type="button" id="backToSignIn" class="acct-link acct-back">← Back to sign in</button>
   <h3>Create account</h3><p>Save your delivery details and order history. We’ll send an email to verify your account.</p>
   <label>Email<input id="accountEmail" class="form-control" type="email" autocomplete="email" placeholder="Email" required value="${e(email)}"></label>
   <label>Password<input id="accountPassword" class="form-control" type="password" autocomplete="new-password" placeholder="At least 6 characters" minlength="6" required></label>
   <label>Confirm password<input id="confirmAccountPassword" class="form-control" type="password" autocomplete="new-password" placeholder="Confirm password" minlength="6" required></label>
   <button type="submit" class="btn-minimal btn-primary-minimal acct-wide">CREATE ACCOUNT</button>
   <p class="acct-terms">See our <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</p>
   <button type="button" id="resendConfirmation" class="acct-link">Resend verification email</button><p id="authStatus" class="acct-status" role="status"></p>
   </form>`;
  $('backToSignIn').onclick=()=>renderAccount();
  $('resendConfirmation').onclick=run(async()=>{
   const email=$('accountEmail').value.trim();if(!$('accountEmail').checkValidity()||!email)throw new Error('Enter a valid email.');
   const {error}=await supabase.auth.resend({type:'signup',email,options:{emailRedirectTo:location.origin+location.pathname}});
   if(error)throw authError(error); $('authStatus').textContent='If the account needs verification, a new email has been requested. Check your inbox and spam folder.';
  });
  $('registrationForm').onsubmit=async event=>{
   event.preventDefault();
   const submit=event.currentTarget.querySelector('[type="submit"]');
   if(submit.disabled)return;
   submit.disabled=true;
   try {
    if($('accountPassword').value!==$('confirmAccountPassword').value)throw new Error('Passwords do not match.');
    await authenticate(true);
   } catch(error) { if($('authStatus'))$('authStatus').textContent=error.message;toast(error.message,'error'); }
   finally {submit.disabled=false;}
  };
  $('accountContent').scrollTop=0;
  $('accountEmail').focus({preventScroll:true});
 }
 // Step 1 of a reset: email the link. The answer never says whether the account exists.
 function renderForgotPassword() {
  if($('forgotForm'))return; // a background refresh must not wipe what is being typed
  const email=$('accountEmail')?.value||'';
  $('accountContent').innerHTML=`<form id="forgotForm" class="acct acct-form" novalidate>
   <button type="button" id="backToSignIn" class="acct-link acct-back">← Back to sign in</button>
   <h3>Forgot password</h3><p>${linkExpired?'That email link has expired or was already used. To reset your password, ask for a new link here.':'Enter your account email. We’ll send you a link to confirm it’s you and set a new password.'}</p>
   <label>Email<input id="accountEmail" class="form-control" type="email" autocomplete="email" placeholder="you@example.com" value="${e(email)}"></label>
   <button id="sendReset" type="submit" class="btn-minimal btn-primary-minimal acct-wide">SEND RESET LINK</button>
   <p id="authStatus" class="acct-status" role="status"></p>
  </form>`;
  $('backToSignIn').onclick=()=>{linkExpired=false;renderAccount();};
  $('forgotForm').onsubmit=event=>{event.preventDefault();run(async()=>{
   const email=$('accountEmail').value.trim(),status=$('authStatus');
   if(!email||!$('accountEmail').checkValidity())throw new Error('Enter a valid email.');
   status.textContent='';
   // The link returns to the address the customer is on now, so it follows the site to a new domain.
   const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});
   if(error){const friendly=authError(error);status.textContent=friendly.message;throw friendly;}
   status.textContent=`If ${email} has an account, a reset link is on its way. Open it to set a new password. Check your spam folder too.`;
  })({currentTarget:$('sendReset')});};
  $('accountContent').scrollTop=0;
  $('accountEmail').focus({preventScroll:true});
 }
 // Step 2: the email link signed them in; choose the new password.
 function renderNewPassword(user) {
  if($('newPasswordForm'))return;
  $('accountContent').innerHTML=`<form id="newPasswordForm" class="acct acct-form" novalidate>
   <h3>Set a new password</h3><p>For ${e(user.email)}</p>
   <input type="email" autocomplete="username" value="${e(user.email)}" hidden>
   <label>New password<input id="newPassword" class="form-control" type="password" autocomplete="new-password" placeholder="At least 8 characters"></label>
   <label>Confirm new password<input id="confirmNewPassword" class="form-control" type="password" autocomplete="new-password" placeholder="Type it again"></label>
   <button id="saveNewPassword" type="submit" class="btn-minimal btn-primary-minimal acct-wide">SAVE NEW PASSWORD</button>
   <p class="acct-switch"><button id="keepPassword" type="button" class="acct-link">Not now</button></p>
   <p id="authStatus" class="acct-status" role="status"></p>
  </form>`;
  $('keepPassword').onclick=()=>{resetting=false;renderAccount();};
  $('newPasswordForm').onsubmit=event=>{event.preventDefault();run(async()=>{
   const password=$('newPassword').value,status=$('authStatus');
   const refuse=error=>{status.textContent=error.message;throw error;};
   if(password.length<8)refuse(new Error('Use at least 8 characters for your password.'));
   if(password!==$('confirmNewPassword').value)refuse(new Error('Passwords do not match.'));
   const {error}=await supabase.auth.updateUser({password});
   if(error)refuse(authError(error));
   resetting=false;toast('Password changed. You are signed in.');await renderAccount();
  })({currentTarget:$('saveNewPassword')});};
  $('accountContent').scrollTop=0;
 }
 // The site was opened from a password email: works = the link signed them in.
 function passwordLink(works) {
  resetting=works;linkExpired=!works;
  if(!works&&getSession()?.user){linkExpired=false;toast('That email link has expired or was already used.','error');}
 }
 // Supabase auth messages are technical ("email rate limit exceeded"); say what to do instead.
 function authError(error) {
  const code=error?.code||'',text=String(error?.message||'').toLowerCase();
  let message=error?.message||'Something went wrong. Please try again.';
  if(text.includes('only request this after'))message='Please wait a minute before asking for another email.';
  else if(code==='email_address_not_authorized'||text.includes('not authorized')||text.includes('error sending'))message='We can’t send emails right now. Please try again later, or place your order as a guest.';
  else if(code==='same_password')message='Choose a password different from your old one.';
  else if(code==='session_not_found'||error?.name==='AuthSessionMissingError')message='This link is no longer valid. Sign out and ask for a new one.';
  else if(code==='over_email_send_rate_limit'||text.includes('rate limit'))message='Too many emails requested right now, so we could not send yours. Please try again in a little while, or place your order as a guest.';
  else if(code==='invalid_credentials'||text.includes('invalid login'))message='Wrong email or password.';
  else if(code==='email_not_confirmed'||text.includes('not confirmed'))message='Please verify your email first: open the link we sent (check spam). Use "Resend verification email" if needed.';
  else if(code==='user_already_exists'||text.includes('already registered'))message='An account with this email already exists. Sign in instead.';
  else if(code==='weak_password')message='Choose a stronger password (at least 6 characters).';
  return Object.assign(new Error(message),{cause:error});
 }
 async function authenticate(signUp) {
  const email=$('accountEmail').value.trim(),password=$('accountPassword').value;
  if(!email||!$('accountEmail').checkValidity()||!password)throw new Error('Enter a valid email and password.');
  if(signUp&&password.length<6)throw new Error('Use at least 6 characters for your password.');
  staffLoginRedirect=!signUp;
  const {data,error}=signUp?await supabase.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}}):await supabase.auth.signInWithPassword({email,password});
  if(error) { staffLoginRedirect=false;const friendly=authError(error);$('authStatus').textContent=friendly.message;throw friendly; }
  if(signUp&&!data.session)$('authStatus').textContent='Verification email requested. Check your inbox and spam folder. If it does not arrive, the restaurant must check its email delivery configuration.';
  else toast('Signed in.');
 }
 function renderGuestHistory() {
  const list=receipts().slice(0,5),target=$('guestHistory');
  target.closest('.acct-guest')?.toggleAttribute('hidden',!list.length);
  target.innerHTML=list.map(r=>orderCard({id:r.id})).join('')||'<p class="acct-empty">Orders you place on this device show up here.</p>';
  bindTracking(target);
  // Fill in number, status and total for each saved order.
  list.forEach(r=>api('detail',{id:r.id,token:r.token}).then(({order})=>{
   const card=target.querySelector(`[data-track="${CSS.escape(r.id)}"]`);
   if(card)card.outerHTML=orderCard(order);
   bindTracking(target);
  }).catch(()=>{}));
 }
 async function refreshHistory() {
  const target=$('accountHistory');if(!target)return;
  const {orders,count}=await api('list',{page:historyPage});
  if(!$('accountHistory'))return;
  target.innerHTML=orders.map(o=>orderCard(o)).join('')||'<p class="acct-empty">No orders yet. Your orders will show up here.</p>';
  bindTracking(target);$('historyPrev').disabled=historyPage===0;$('historyNext').disabled=(historyPage+1)*30>=count;
  $('historyPrev').closest('.acct-pager').hidden=count<=30;
 }
 const bindTracking=element=>element.querySelectorAll('[data-track]').forEach(b=>b.onclick=run(()=>openDetail(b.dataset.track)));
 const itemsHTML=order=>`<ul class="oms-items">${order.items.map(i=>`<li><span>${e(i.quantity)} × ${e(i.name)}${i.portion&&i.portion!=='single'?` <small>(${e(i.portion)})</small>`:''}</span><strong>${money(i.quantity*i.price)}</strong></li>`).join('')}</ul>`;
 function orderCard(o) {
  const when=o.created_at?new Date(o.created_at).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'Tap to track';
  return `<button type="button" class="acct-order" data-track="${e(o.id)}"><span class="acct-order-main"><strong>${e(orderNumber(o))}</strong><small>${e(when)}${o.order_type?' · '+e(label(o.order_type)):''}</small></span>${o.order_status?`<span class="oms-badge ${e(o.order_status)}">${e(label(o.order_status))}</span>`:''}${o.total!=null?`<strong class="acct-order-total">${money(o.total)}</strong>`:''}<i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`;
 }
 // UPI instructions while an order waits for a UPI payment: the amount, the restaurant's UPI ID and
 // a link that opens the customer's UPI app with everything filled in.
 const upiBox=o=>{
  if(!config.upiId)return '';
  const amount=Number(o.advance_due).toFixed(2),note=`NEWFORM ${orderNumber(o)}`;
  const link=`upi://pay?pa=${encodeURIComponent(config.upiId)}&pn=${encodeURIComponent(config.upiName||'NEWFORM')}&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`;
  return `<div class="track-upi"><p><strong>Pay ${e(money(o.advance_due))} by UPI</strong> to <b>${e(config.upiId)}</b>${config.upiName?` (${e(config.upiName)})`:''} with the note “${e(note)}”. The kitchen starts as soon as the restaurant sees it arrive.</p><a class="btn-minimal btn-primary-minimal" href="${e(link)}"><i class="fa-solid fa-qrcode"></i> Open UPI app</a></div>`;
 };
 const paymentName=method=>({cash:'Pay at counter',cod:'Cash on delivery',whatsapp:'Arranged with restaurant',razorpay:'Online',upi:'UPI'})[method]||method;
 async function placeOrder() {
  if(placing)return;if(!getCart().length)return toast('Your cart is empty.');
  if(!shop().open)return toast(shop().message);
  placing=true;const button=$('placeOrderBtn');button.disabled=true;button.textContent='SAVING ORDER…';
  try {
   const payload={customer:{name:$('custName').value.trim(),phone:$('custPhone').value.trim(),address:$('custAddress').value.trim(),table:$('tableNumber').value.trim(),order_type:$('orderType').value,pay_plan:config.prepayRequired&&config.partialPayment?(document.querySelector('[name="payPlan"]:checked')?.value||'full'):'full'},items:getCart().map(i=>({id:i.id,portion:i.portion?.toLowerCase()||'single',quantity:i.quantity})),method:document.querySelector('[name="paymentMethod"]:checked')?.value};
   if(!payload.method)throw new Error($('noPayMethod').textContent);
   if(!payload.customer.name||!payload.customer.phone)throw new Error('Enter your name and phone number.');
   if(payload.customer.order_type==='delivery'&&!payload.customer.address)throw new Error('Enter a delivery address.');
   if(payload.customer.order_type==='delivery'){
    // One tap: a saved pin is re-priced on the spot; with no pin yet the map opens, then the order goes through.
    if(!deliveryQuote||Date.parse(deliveryQuote.expires_at)<=Date.now()){
     button.textContent='CHECKING DELIVERY…';
     if(deliveryPin)await quotePin(deliveryPin);
     else if(!await choosePin())throw new Error('Set your delivery pin on the map to continue.');
     button.textContent='SAVING ORDER…';
    }
    payload.customer.quote_id=deliveryQuote.id;
   }
   if(payload.customer.order_type==='dine_in'&&!payload.customer.table)throw new Error('Enter your table number.');
   // Persist only a fingerprint and random identifiers, not addresses/passwords.
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({user:getSession()?.user.id,...payload})))),x=>x.toString(16).padStart(2,'0')).join('');
   let pending=readJSON(pendingKey,null);
   if(pending?.digest!==digest)pending={digest,requestId:crypto.randomUUID(),token:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};
   localStorage.setItem(pendingKey,JSON.stringify(pending));
   const {order}=await api('create',{...payload,requestId:pending.requestId,token:pending.token});
   localStorage.setItem(receiptKey,JSON.stringify([{id:order.id,token:pending.token},...receipts().filter(r=>r.id!==order.id)].slice(0,20)));
   localStorage.removeItem(pendingKey);onPlaced();
   await openDetail(order.id);
   toast(`Order ${orderNumber(order)} placed.`);
  } catch(error){
   if(error.outOfRange){toast('We can’t deliver to that pin.','error');$('deliveryOutOfRange').scrollIntoView({block:'center',behavior:'smooth'});}
   else if(!error.shown)toast(error.message,'error');
  }finally{placing=false;button.disabled=false;button.innerHTML='<i class="fa-solid fa-bag-shopping"></i> PLACE ORDER';syncShop();}
 }
 function closeTracking(){detailId=null;askingCancel=null;detailVersion++;$('trackingModal').classList.remove('active');$('overlay').classList.remove('active');}
 async function openDetail(id) {
  showModal('trackingModal');detailId=id;askingCancel=null;
  $('trackingContent').innerHTML='<div id="orderDetailState" aria-live="polite">Loading order…</div><div id="orderSupport"></div>';
  await refreshDetail();
 }
 async function refreshDetail() {
  const id=detailId,version=++detailVersion;
  const {order:o,events,tickets,invoice,driverLocation,cancel}=await api('detail',{id,token:tokenFor(id)});
  if(detailId!==id||version!==detailVersion||!$('orderDetailState'))return;
  const previous=lastStatus.get(o.id);lastStatus.set(o.id,o.order_status);
  const [headline,subline]=trackingCopy(o);
  // Tell the customer when the restaurant moves their order while this screen is open.
  if(previous&&previous!==o.order_status){toast(headline);navigator.vibrate?.(150);}
  const steps=['new','confirmed','preparing','ready',...(o.order_type==='delivery'?['out_for_delivery']:[]),'completed'];
  const index=steps.indexOf(o.order_status),times=stepTimes(events);
  const clock=value=>new Date(value).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'});
  const icon={new:'fa-receipt',awaiting_payment:'fa-credit-card',confirmed:'fa-circle-check',preparing:'fa-fire-burner',ready:o.order_type==='delivery'?'fa-box':'fa-bell-concierge',out_for_delivery:'fa-motorcycle',completed:'fa-face-smile',cancelled:'fa-circle-xmark'}[o.order_status]||'fa-receipt';
  const unpaid=o.payment_status!=='paid'&&o.order_status!=='cancelled';
  const balance=Number(o.total)-Number(o.advance_paid||0);
  const payNote=o.payment_status==='paid'?'Paid':o.order_status==='cancelled'&&o.payment_status!=='refunded'&&!(Number(o.advance_paid)>0)?'Nothing to pay':o.order_status==='awaiting_payment'&&o.advance_due?`Pay ${money(o.advance_due)} ${o.advance_method==='upi'?'by UPI':'online'} to confirm this order`:Number(o.advance_paid)>0?`${money(o.advance_paid)} paid · pay ${money(balance)} ${o.payment_method==='cod'?'in cash on delivery':'at the counter'}`:o.payment_method==='cash'?`Pay ${money(o.total)} at the counter`:o.payment_method==='cod'?`Pay ${money(o.total)} in cash on delivery`:o.payment_method==='whatsapp'?'Payment arranged with the restaurant':label(o.payment_status);
  const live=!['completed','cancelled'].includes(o.order_status);
  $('orderDetailState').innerHTML=`<section class="track-hero track-${e(o.order_status)}"><i class="fa-solid ${icon}" aria-hidden="true"></i><div><h3>${e(headline)}</h3><p>${e(subline)}</p></div></section>
   ${o.order_status==='cancelled'?'':`<ol class="track-steps">${steps.map((s,i)=>`<li class="${i<index?'done':i===index?'current':''}"><span>${e(label(s))}</span><small>${times.has(s)&&i<=index?e(clock(times.get(s))):''}</small></li>`).join('')}</ol>`}
   ${o.order_status==='out_for_delivery'?driverCard(o,times,driverLocation):''}
   ${o.order_status==='awaiting_payment'&&o.advance_method==='upi'&&live?upiBox(o):''}
   ${((o.payment_method==='razorpay'&&!['paid','refunded'].includes(o.payment_status))||(o.advance_method==='razorpay'&&o.order_status==='awaiting_payment'))&&live?'<button id="payOrderBtn" class="btn-minimal btn-primary-minimal">PAY / RETRY PAYMENT</button>':''}
   <section class="track-card"><div class="oms-card-heading"><h4>ORDER ${e(orderNumber(o))} <span class="track-ref">Ref ${e(orderRef(o))}</span></h4><small>${e(new Date(o.created_at).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}))}</small></div>
   ${itemsHTML(o)}
   <dl class="track-totals"><dt>Subtotal</dt><dd>${money(o.subtotal)}</dd><dt>GST</dt><dd>${money(o.tax)}</dd>${o.order_type==='delivery'?`<dt>Delivery${o.delivery_distance_m!=null?' · '+(o.delivery_distance_m/1000).toFixed(1)+' km':''}</dt><dd>${money(o.delivery_fee||0)}</dd>`:''}<dt class="track-total">Total</dt><dd class="track-total">${money(o.total)}</dd></dl>
   <p class="track-pay${unpaid?'':' is-paid'}"><i class="fa-solid ${unpaid?'fa-wallet':'fa-circle-check'}"></i> ${e(payNote)}</p>
   ${invoice?`<a class="btn-minimal track-invoice" href="invoice.html?order=${e(encodeURIComponent(o.id))}" target="_blank" rel="noopener"><i class="fa-solid fa-file-invoice"></i> VIEW INVOICE ${e(invoice.invoice_no)}</a>`:''}</section>
   <section class="track-card"><h4>${e(label(o.order_type).toUpperCase())}</h4><p>${e(o.customer_name||'')}${o.phone?' · '+e(o.phone):''}${o.table_number?'<br>Table '+e(o.table_number):''}${o.delivery_address?'<br>'+e(o.delivery_address):''}</p></section>
   ${cancelBox(o,cancel)}
   ${live?'<p class="track-live"><span></span> Updates automatically while this screen is open</p>':''}`;
  placeLiveMap(o,driverLocation);
  bindCancel(o,cancel);
  if($('payOrderBtn'))$('payOrderBtn').onclick=run(()=>pay(o));
  // Keep unsent messages and keyboard focus intact during realtime refreshes.
  const support=$('orderSupport');
  if(['kitchen','delivery'].includes(role)){support.replaceChildren();return;}
  if(support.contains(document.activeElement)||[...support.querySelectorAll('textarea')].some(t=>t.value))return;
  support.innerHTML=`<h4>NEED HELP WITH THIS ORDER?</h4>${tickets.map(t=>`<section class="ticket"><strong>Ticket #${e(t.id.slice(0,8))}: ${e(t.subject)}</strong><span class="oms-badge">${e(label(t.status))}</span><div>${t.ticket_messages.sort((a,b)=>a.created_at.localeCompare(b.created_at)).map(m=>`<p class="ticket-message"><small>${e(m.author_role)} · ${e(new Date(m.created_at).toLocaleString())}</small><br>${e(m.message)}</p>`).join('')}</div><form data-ticket="${e(t.id)}"><label>Reply<textarea class="form-control" required maxlength="2000" name="message" rows="2"></textarea></label>${['admin','staff'].includes(role)?`<label>Status<select name="status" class="form-control">${['open','in_progress','resolved'].map(s=>`<option value="${s}" ${s===t.status?'selected':''}>${e(label(s))}</option>`).join('')}</select></label>`:''}<button class="btn-minimal" type="submit">SEND UPDATE</button></form></section>`).join('')}<details><summary>REPORT AN ISSUE / RAISE TICKET</summary><form id="newTicketForm"><label>Issue<input name="subject" class="form-control" required minlength="3" maxlength="120" placeholder="Missing item, delivery delay…"></label><label>Tell us what happened<textarea name="message" class="form-control" required maxlength="2000" rows="3"></textarea></label><button class="btn-minimal btn-primary-minimal" type="submit">RAISE TICKET</button></form></details>`;
  support.querySelectorAll('form').forEach(form=>form.onsubmit=async event=>{
   event.preventDefault();const button=form.querySelector('button');if(button.disabled)return;button.disabled=true;
   try{const fields=new FormData(form);await api('ticket',{id,token:tokenFor(id),ticketId:form.dataset.ticket,subject:fields.get('subject'),message:fields.get('message'),status:fields.get('status')});form.reset();button.blur();await refreshDetail();toast('Your ticket has been updated.');}catch(error){toast(error.message);}finally{button.disabled=false;}
  });
 }
 // Cancelling: `cancel` is the server's answer ('yes', 'paid' or 'confirmed'; missing before the backend supports it).
 function cancelBox(o,cancel) {
  if(cancel==='paid')return '<p class="track-help">This order is paid. To cancel it, send us a message below.</p>';
  if(cancel==='confirmed'&&['confirmed','preparing'].includes(o.order_status))return '<p class="track-help">The restaurant has confirmed this order, so it can’t be cancelled here. If something is wrong, send us a message below.</p>';
  if(cancel!=='yes')return '';
  const paying=o.order_status==='awaiting_payment'?' If you have already sent the payment, keep the order and send us a message below instead.':'';
  return `<div class="track-cancel"><button type="button" id="cancelOrderBtn" class="acct-link"${askingCancel===o.id?' hidden':''}>Cancel order</button>
   <div id="cancelAsk" role="group" aria-label="Cancel this order?"${askingCancel===o.id?'':' hidden'}><p><strong>Cancel this order?</strong> This can’t be undone.${paying}</p>
   <button type="button" id="cancelYes" class="btn-minimal track-cancel-yes">YES, CANCEL</button><button type="button" id="cancelNo" class="btn-minimal">KEEP ORDER</button></div></div>`;
 }
 function bindCancel(o,cancel) {
  if(cancel!=='yes'){askingCancel=null;return;}
  const ask=open=>{askingCancel=open?o.id:null;$('cancelAsk').hidden=!open;$('cancelOrderBtn').hidden=open;(open?$('cancelNo'):$('cancelOrderBtn')).focus();};
  $('cancelOrderBtn').onclick=()=>ask(true);
  $('cancelNo').onclick=()=>ask(false);
  $('cancelYes').onclick=run(async()=>{
   // Refused (e.g. confirmed a moment ago): the refresh shows why the button is gone.
   try{await api('customer_cancel',{id:o.id,token:tokenFor(o.id)});}finally{askingCancel=null;await refreshDetail().catch(()=>{});}
  });
 }
 // On the way: who is bringing it, a Call button, how far away they are and roughly when they arrive.
 function driverCard(o,times,spot) {
  const name=o.driver?.display_name,phone=o.driver?.phone?String(o.driver.phone).replace(/[^0-9+]/g,''):'';
  const home=Number.isFinite(o.delivery_latitude)&&Number.isFinite(o.delivery_longitude)?[o.delivery_longitude,o.delivery_latitude]:null;
  const metres=spot&&home?straightMetres([spot.longitude,spot.latitude],home):null;
  const eta=deliveryEta({outAt:times.get('out_for_delivery'),distanceM:o.delivery_distance_m,driverMetres:metres});
  const seen=spot?Math.max(0,Math.round((Date.now()-Date.parse(spot.updated_at))/60000)):null;
  const away=metres==null?'':metres<150?'Your driver is almost there':`Driver is ${(metres/1000).toFixed(1)} km away`;
  const lines=[eta!=null?(metres!=null&&metres<150?'Arriving now':`Arriving in about ${eta} min`):null,away?`${away}${seen>=2?` · last seen ${seen} min ago`:''}`:null].filter(Boolean);
  return `<section class="track-driver"><div class="track-driver-head"><span class="track-driver-icon" aria-hidden="true"><i class="fa-solid fa-motorcycle"></i></span>
   <div><strong>${e(name||'Your delivery partner')}</strong><small>${name?'Your delivery partner':'On the way to you'}</small></div>
   ${phone?`<a class="btn-minimal track-call" href="tel:${e(phone)}"><i class="fa-solid fa-phone"></i> Call</a>`:''}</div>
   ${lines.length?`<p class="track-eta">${lines.map(e).join('<br>')}</p>`:''}
   ${metres!=null?'<div data-live-map></div>':''}</section>`;
 }
 // The map element survives the 10-second refreshes (re-rendering would reload it), so it is moved
 // into each new render instead of rebuilt.
 function placeLiveMap(o,spot) {
  const slot=document.querySelector('#orderDetailState [data-live-map]');
  if(!slot||!spot)return;
  if(!liveMapEl)liveMapEl=Object.assign(document.createElement('div'),{className:'live-map'});
  slot.replaceWith(liveMapEl);
  pinPicker().then(({showLiveMap})=>showLiveMap(liveMapEl,{rider:{lat:spot.latitude,lng:spot.longitude},home:{lat:o.delivery_latitude,lng:o.delivery_longitude}})).catch(()=>{liveMapEl.hidden=true;});
 }
 async function loadRazorpay() {
  if(window.Razorpay)return;
  await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://checkout.razorpay.com/v1/checkout.js';script.onload=resolve;script.onerror=()=>{script.remove();reject(new Error('Payment checkout could not load. Please retry.'));};document.head.append(script);});
 }
 async function pay(order) {
  if(paying)return;paying=true;
  try {
   const settings=await api('pay',{id:order.id,token:tokenFor(order.id)});
   if(settings.paid){toast('Payment already received.');await refreshDetail();return;}
   await loadRazorpay();
   await new Promise(resolve=>{
    const checkout=new window.Razorpay({...settings,name:'NEWFORM Restaurant',description:'Order '+orderNumber(order),prefill:{name:order.customer_name,contact:order.phone,email:getSession()?.user.email},modal:{ondismiss:()=>{toast('Checkout closed. Your order is saved; you can retry payment.');resolve();}},handler:async response=>{
     try{const verified=await api('verify',{id:order.id,token:tokenFor(order.id),...response});toast(verified.paid?'Payment verified and received.':'Payment is awaiting confirmation. We will update this order automatically.');await refreshDetail();}catch(error){toast(error.message);}finally{resolve();}
    }});
    checkout.on('payment.failed',()=>toast('Payment failed. You can retry; this order has not been marked paid.'));
    checkout.open();
   });
  } finally{paying=false;}
 }
 return {init,sessionChanged,renderAccount,passwordLink,renderOrders,placeOrder,updateCheckout,closeTracking,openDetail,getRole:()=>role,getShop:shop};
}
