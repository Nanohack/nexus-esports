-- Synthetic shared-device fixtures; everything is rolled back.
begin;
do $test$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  ep text:='https://fcm.googleapis.com/fcm/send/nexus-shared-device-test';
  n integer;
  label_a text;
  label_b text;
begin
  insert into auth.users(id,email,aud,role)
  values(a,a::text||'@example.invalid','authenticated','authenticated'),
        (b,b::text||'@example.invalid','authenticated','authenticated');
  insert into nexus_private.arena_profiles(user_id,alias,username)
  values(a,'Alpha Test','alpha_test'),(b,'Bravo Test','bravo_test');
  insert into public.push_subscriptions(endpoint,user_id,subscription,account_label)
  values
    (ep,a,jsonb_build_object('endpoint',ep,'keys',jsonb_build_object('p256dh','x','auth','y')),'alpha_test'),
    (ep,b,jsonb_build_object('endpoint',ep,'keys',jsonb_build_object('p256dh','x','auth','y')),'bravo_test');
  select count(*) into n from public.push_subscriptions where endpoint=ep;
  if n<>2 then raise exception 'FAIL: one device must support two separate account mappings'; end if;

  update nexus_private.arena_profiles set username='alpha_renamed' where user_id=a;
  select account_label into label_a from public.push_subscriptions where endpoint=ep and user_id=a;
  select account_label into label_b from public.push_subscriptions where endpoint=ep and user_id=b;
  if label_a<>'alpha_renamed' then raise exception 'FAIL: account label did not follow username change'; end if;
  if label_b<>'bravo_test' then raise exception 'FAIL: updating one username changed another account label'; end if;

  delete from public.push_subscriptions where endpoint=ep and user_id=a;
  select count(*) into n from public.push_subscriptions where endpoint=ep;
  if n<>1 or not exists(select 1 from public.push_subscriptions where endpoint=ep and user_id=b) then
    raise exception 'FAIL: turning off one account removed the other account mapping';
  end if;
end
$test$;
rollback;
select 'PASS: same endpoint maps to separate accounts; labels follow profile usernames; account-level off preserves other account' as result;
