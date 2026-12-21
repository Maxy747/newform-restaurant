import test from 'node:test';
import assert from 'node:assert/strict';
import {readAdminTheme,saveAdminTheme,ADMIN_THEME_KEY,SHARED_THEME_KEY} from '../admin-policy.js';

const memory=(init={})=>{const map=new Map(Object.entries(init));return{getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>map.set(k,String(v)),map};};

test('console theme no longer touches the website staff theme key',()=>{
 const s=memory({[SHARED_THEME_KEY]:'light'});
 saveAdminTheme(s,'dark');
 assert.equal(s.getItem(SHARED_THEME_KEY),'light');
 assert.equal(readAdminTheme(s),'dark');
});

test('first visit after the split copies the old shared choice once, then they move apart',()=>{
 const s=memory({[SHARED_THEME_KEY]:'dark'});
 assert.equal(readAdminTheme(s),'dark');
 assert.equal(s.getItem(ADMIN_THEME_KEY),'dark');
 s.setItem(SHARED_THEME_KEY,'light'); // staff changes the website theme later
 assert.equal(readAdminTheme(s),'dark');
});

test('nothing saved, junk values and blocked storage fall back to the default',()=>{
 assert.equal(readAdminTheme(memory()),null);
 assert.equal(readAdminTheme(memory({[SHARED_THEME_KEY]:'purple'})),null);
 const blocked={getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}};
 assert.equal(readAdminTheme(blocked),null);
 assert.doesNotThrow(()=>saveAdminTheme(blocked,'dark'));
 assert.equal(readAdminTheme(undefined),null);
});
