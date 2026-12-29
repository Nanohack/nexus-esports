import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
const URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://rkklgzckvnzpzbsijxdi.supabase.co';
const KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM';
// Store refresh credentials only in the operating system's encrypted store.
// Chunk long sessions; replace the pointer after all new chunks have been written.
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const pointer = key => key + '.pointer';
async function getParts(key, index) {
  if (!index || !Number.isInteger(index.count) || index.count < 1 || index.count > 128 || !/^[a-z0-9]+$/.test(index.gen)) return null;
  const pieces = await Promise.all(Array.from({length:index.count}, (_, i)=>SecureStore.getItemAsync(key+'.'+index.gen+'.'+i, options)));
  return pieces.some(p=>p===null) ? null : pieces.join('');
}
async function readIndex(key) { try {return JSON.parse(await SecureStore.getItemAsync(pointer(key), options) || 'null');}catch{return null;} }
async function discard(key, index) {
  if (!index || !/^[a-z0-9]+$/.test(index.gen) || !Number.isInteger(index.count) || index.count<1 || index.count>128) return;
  await Promise.all(Array.from({length:index.count}, (_,i)=>SecureStore.deleteItemAsync(key+'.'+index.gen+'.'+i,options).catch(()=>{})));
}
export const secureStorage = {
  async getItem(key) { return getParts(key, await readIndex(key)); },
  async setItem(key, value) {
    const previous=await readIndex(key), gen=Date.now().toString(36)+Math.random().toString(36).slice(2);
    const pieces=String(value).match(/[\s\S]{1,800}/g)||[''];
    if(pieces.length>128)throw Error('Secure session too large.');
    const index={gen,count:pieces.length};
    try {await Promise.all(pieces.map((part,i)=>SecureStore.setItemAsync(key+'.'+gen+'.'+i,part,options)));await SecureStore.setItemAsync(pointer(key),JSON.stringify(index),options);}
    catch(error){await discard(key,index);throw error;}
    await discard(key,previous);
  },
  async removeItem(key){const previous=await readIndex(key);await SecureStore.deleteItemAsync(pointer(key),options);await discard(key,previous);}
};
export const db=createClient(URL,KEY,{auth:{storage:secureStorage,autoRefreshToken:true,persistSession:true,detectSessionInUrl:false,flowType:'pkce'}});
AppState.addEventListener('change',state=>state==='active'?db.auth.startAutoRefresh():db.auth.stopAutoRefresh());
export const arena=async(act,arg={})=>unwrap(await db.rpc('nexus_arena',{act,arg}));
export const squad=async(p_action,extra={})=>unwrap(await db.rpc('nexus_squad_action',{p_action,...extra}));
export function unwrap(result){if(result.error)throw result.error;return result.data;}
export async function fetchTournaments(){
  return unwrap(await db.from('tournaments').select('id,name,mode,entry_fee,prize,match_date,status,image_url,deleted,arena_rules').eq('deleted',false).eq('entry_fee',0).eq('prize',0).order('match_date',{ascending:true}).limit(100));
}
export async function fetchEntries(id){
  return unwrap(await db.from('registrations').select('id,tournament_id,status,created_at,checked_in_at,tournaments!inner(id,name,match_date,entry_fee,prize,deleted)').eq('user_id',id).eq('tournaments.entry_fee',0).eq('tournaments.prize',0).eq('tournaments.deleted',false).order('created_at',{ascending:false}).limit(80));
}
export async function fetchNotices(id){
  return unwrap(await db.from('nexus_notices').select('id,kind,title,body,created_at,action_ref').or('user_id.is.null,user_id.eq.'+id).order('created_at',{ascending:false}).limit(100));
}
