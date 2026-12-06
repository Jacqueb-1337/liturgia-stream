<?php
declare(strict_types=1);
// The API carries only signaling messages, never camera media.
header('Content-Type: application/json');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
function reply(int $code,array $data): void {http_response_code($code);echo json_encode($data,JSON_UNESCAPED_SLASHES);exit;}
if($_SERVER['REQUEST_METHOD']!=='POST')reply(405,['error'=>'POST required']);
if((int)($_SERVER['CONTENT_LENGTH']??0)>120000)reply(413,['error'=>'Too large']);
try{
 $body=json_decode(file_get_contents('php://input',false,null,0,120001),true,16,JSON_THROW_ON_ERROR);
 if(!is_array($body))reply(400,['error'=>'Invalid request']);
 $id=$body['id']??'';$key=$body['key']??'';$op=$body['op']??'';
 if(!is_string($id)||!preg_match('/^[a-f0-9]{64}$/D',$id)||!is_string($key)||!preg_match('/^[a-f0-9]{64}$/D',$key)||!is_string($op))reply(400,['error'=>'Invalid credentials']);
 $host=hash_equals($id,hash('sha256',$key));$now=time();
 // Private directory outside document root. Refuse to operate if inaccessible.
 $dir=sys_get_temp_dir().'/liturgia-camera-'.substr(hash('sha256',__DIR__),0,24);
 if(!is_dir($dir)&&!@mkdir($dir,0700)&&!is_dir($dir))throw new RuntimeException('Storage unavailable');
 if(is_link($dir)||!is_writable($dir))throw new RuntimeException('Invalid storage');
 $db=new PDO('sqlite:'.$dir.'/signaling.sqlite',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $db->exec('PRAGMA busy_timeout=3000');
 $db->exec('CREATE TABLE IF NOT EXISTS slots (id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT NOT NULL, number INTEGER NOT NULL, host_until INTEGER NOT NULL, session TEXT, phone_until INTEGER NOT NULL DEFAULT 0, offer TEXT, answer TEXT)');
 $db->exec('BEGIN IMMEDIATE');
 $db->prepare('DELETE FROM slots WHERE host_until < ?')->execute([$now-120]);
 $get=$db->prepare('SELECT * FROM slots WHERE id=?');$get->execute([$id]);$row=$get->fetch(PDO::FETCH_ASSOC);
 $finish=function(int $code,array $data)use($db){$db->exec('COMMIT');reply($code,$data);};
 if($host&&$op==='host'){
  $token=$body['token']??'';$name=$body['name']??'';$number=$body['number']??0;
  if(!is_string($token)||!preg_match('/^[a-f0-9]{64}$/D',$token)||!is_string($name)||strlen($name)>320||!is_int($number)||$number<1||$number>999)$finish(400,['error'=>'Invalid slot']);
  $hash=hash('sha256',$token);
  if(!$row){
   if((int)$db->query('SELECT COUNT(*) FROM slots')->fetchColumn()>=2000)$finish(503,['error'=>'Capacity reached']);
   $db->prepare('INSERT INTO slots(id,token,name,number,host_until) VALUES(?,?,?,?,?)')->execute([$id,$hash,$name,$number,$now+30]);
  }else{
   if(!hash_equals($row['token'],$hash)||$row['host_until']<$now||$row['phone_until']<$now){
    $db->prepare('UPDATE slots SET session=NULL,phone_until=0,offer=NULL,answer=NULL WHERE id=?')->execute([$id]);
    $row['session']=null;$row['offer']=null;$row['answer']=null;
   }
   $db->prepare('UPDATE slots SET token=?,name=?,number=?,host_until=? WHERE id=?')->execute([$hash,$name,$number,$now+30,$id]);
  }
  $finish(200,['session'=>$row['session']??null,'offer'=>$row['offer']??null,'answerSet'=>isset($row['answer'])]);
 }
 if(!$row||$row['host_until']<$now)$finish(404,['error'=>'Camera offline']);
 $session=$body['session']??'';
 if($host){
  if($op==='remove'){$db->prepare('DELETE FROM slots WHERE id=?')->execute([$id]);$finish(200,['ok'=>true]);}
  if(!is_string($session)||!$row['session']||!hash_equals($row['session'],$session))$finish(409,['error'=>'Session expired']);
  if($op==='disconnect'){$db->prepare('UPDATE slots SET session=NULL,phone_until=0,offer=NULL,answer=NULL WHERE id=?')->execute([$id]);$finish(200,['ok'=>true]);}
  if($op==='answer'&&is_string($body['sdp']??null)&&strlen($body['sdp'])<=100000&&$row['offer']!==null){$db->prepare('UPDATE slots SET answer=? WHERE id=?')->execute([$body['sdp'],$id]);$finish(200,['ok'=>true]);}
  $finish(400,['error'=>'Invalid host operation']);
 }
 if(!hash_equals($row['token'],hash('sha256',$key)))$finish(403,['error'=>'Invalid pairing link']);
 if($op==='info')$finish(200,['name'=>$row['name'],'number'=>(int)$row['number'],'busy'=>$row['session']!==null&&$row['phone_until']>=$now]);
 if($op==='join'){
  if($row['session']!==null&&$row['phone_until']>=$now)$finish(409,['error'=>'Camera already in use']);
  $session=bin2hex(random_bytes(32));$db->prepare('UPDATE slots SET session=?,phone_until=?,offer=NULL,answer=NULL WHERE id=?')->execute([$session,$now+25,$id]);$finish(200,['session'=>$session,'name'=>$row['name'],'number'=>(int)$row['number']]);
 }
 if(!is_string($session)||!$row['session']||!hash_equals($row['session'],$session)||$row['phone_until']<$now)$finish(409,['error'=>'Session expired']);
 if($op==='leave'){$db->prepare('UPDATE slots SET session=NULL,phone_until=0,offer=NULL,answer=NULL WHERE id=?')->execute([$id]);$finish(200,['ok'=>true]);}
 if($op==='offer'&&is_string($body['sdp']??null)&&strlen($body['sdp'])<=100000&&$row['offer']===null){$db->prepare('UPDATE slots SET offer=?,phone_until=? WHERE id=?')->execute([$body['sdp'],$now+25,$id]);$finish(200,['ok'=>true]);}
 if($op==='poll'){$db->prepare('UPDATE slots SET phone_until=? WHERE id=?')->execute([$now+25,$id]);$finish(200,['answer'=>$row['answer']]);}
 $finish(400,['error'=>'Invalid operation']);
}catch(Throwable $e){error_log('Liturgia camera signaling: '.$e->getMessage());reply(503,['error'=>'Signaling service unavailable']);}
