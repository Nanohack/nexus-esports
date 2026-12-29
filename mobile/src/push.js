import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { db, unwrap, secureStorage } from './client';
Notifications.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:true,shouldSetBadge:false})});
export async function registerNativeAlerts(user){
  if(!Device.isDevice)throw Error('Use a physical phone for push notifications.');
  const projectId=Constants.expoConfig?.extra?.eas?.projectId||Constants.easConfig?.projectId;
  if(!projectId)throw Error('Push setup is pending app build credentials.');
  if(Platform.OS==='android')await Notifications.setNotificationChannelAsync('nexus-activity',{name:'Nexus activity',importance:Notifications.AndroidImportance.HIGH,vibrationPattern:[0,130,80,130]});
  let permission=await Notifications.getPermissionsAsync();
  if(permission.status!=='granted')permission=await Notifications.requestPermissionsAsync();
  if(permission.status!=='granted')throw Error('Allow notifications in device settings first.');
  const token=(await Notifications.getExpoPushTokenAsync({projectId})).data;
  const storageKey='nexus-native-push-'+user.id;
  const prior=await secureStorage.getItem(storageKey);
  if(prior&&prior!==token){
    unwrap(await db.from('nexus_native_push_devices').delete().eq('user_id',user.id).eq('expo_token',prior));
  }
  unwrap(await db.from('nexus_native_push_devices').upsert({user_id:user.id,expo_token:token,platform:Platform.OS,enabled:true,updated_at:new Date().toISOString()},{onConflict:'user_id,expo_token'}));
  try{await secureStorage.setItem(storageKey,token);}
  catch(error){
    // Avoid an orphaned enabled token if local opt-in persistence fails.
    try{unwrap(await db.from('nexus_native_push_devices').delete().eq('user_id',user.id).eq('expo_token',token));}catch{}
    throw error;
  }
}
export async function disableNativeAlerts(user){
  const token=await secureStorage.getItem('nexus-native-push-'+user.id);
  if(token)unwrap(await db.from('nexus_native_push_devices').delete().eq('user_id',user.id).eq('expo_token',token));
  await secureStorage.removeItem('nexus-native-push-'+user.id);
}
