// Admin → Settings → Two-step login: a code from an authenticator app on top of the password. Each person
// turns it on for their own login. The server (needsSecondStep in _shared/security.js) gives a login that
// has it no staff access until the code is entered, so a stolen password alone opens nothing.
export function createTwoStep({ supabase, toast, run, ask }) {
  const $ = id => document.getElementById(id);
  const mfa = supabase.auth.mfa;
  let pending = null; // the factor being set up, not active until its first code is confirmed

  const checked = ({ data, error }) => {
    if (error) throw Object.assign(new Error(/invalid totp|invalid.*code/i.test(error.message) ? 'That code is not right. Enter the newest code from the app.' : error.message), { code: error.code });
    return data;
  };
  const factors = async () => checked(await mfa.listFactors()).all.filter(factor => factor.factor_type === 'totp');
  const typedCode = id => {
    const code = $(id).value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6-digit code from your authenticator app.');
    return code;
  };

  function show(on) {
    $('twoStepStatus').textContent = on ? 'On' : 'Off';
    $('twoStepStatus').classList.toggle('adm-chip-ok', on);
    $('twoStepStart').hidden = on || Boolean(pending);
    $('twoStepOff').hidden = !on;
    $('twoStepSetup').hidden = !pending;
  }
  async function open() {
    if (pending) return;
    show((await factors()).some(factor => factor.status === 'verified'));
  }

  $('twoStepStart').onclick = run(async () => {
    // An earlier set-up that was never finished would block a new one.
    for (const factor of await factors()) if (factor.status !== 'verified') checked(await mfa.unenroll({ factorId: factor.id }));
    pending = checked(await mfa.enroll({ factorType: 'totp', friendlyName: 'NEWFORM admin', issuer: 'NEWFORM' }));
    $('twoStepQr').src = pending.totp.qr_code;
    $('twoStepSecret').textContent = pending.totp.secret;
    $('twoStepCode').value = '';
    show(false);
    $('twoStepCode').focus();
  });
  $('twoStepCancel').onclick = run(async () => {
    const { id } = pending;
    pending = null;
    show(false);
    checked(await mfa.unenroll({ factorId: id }));
  });
  $('twoStepForm').onsubmit = run(async event => {
    event.preventDefault();
    checked(await mfa.challengeAndVerify({ factorId: pending.id, code: typedCode('twoStepCode') }));
    pending = null;
    $('twoStepQr').removeAttribute('src');
    $('twoStepSecret').textContent = '';
    show(true);
    toast('Two-step login is on. Keep the authenticator app: you need it every time you sign in.', 'success');
  });
  $('twoStepOff').onclick = run(async () => {
    const choice = await ask({ title: 'Turn off two-step login?', message: 'Your password alone will open the admin again.', choices: [{ label: 'Turn it off', value: 'yes', tone: 'danger' }, { label: 'Keep it on', value: null }] });
    if (!choice) return;
    for (const factor of await factors()) checked(await mfa.unenroll({ factorId: factor.id }));
    show(false);
    toast('Two-step login is off.');
  });

  // The code form on the sign-in gate. A right code renews the session, which re-checks access.
  async function enterCode() {
    const factor = (await factors()).find(row => row.status === 'verified');
    if (!factor) throw new Error('No authenticator app is set up for this login. Sign out and sign in again.');
    checked(await mfa.challengeAndVerify({ factorId: factor.id, code: typedCode('gateCode') }));
    $('gateCode').value = '';
  }
  return { open, enterCode };
}
