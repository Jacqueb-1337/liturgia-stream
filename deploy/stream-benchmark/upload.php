<?php
declare(strict_types=1);
// Opt-in upload throughput measurement. Never persist payloads.
header('Content-Type: application/json');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function answer(int $code,array $body):void {http_response_code($code);echo json_encode($body);exit;}
if(($_SERVER['REQUEST_METHOD']??'')==='GET')answer(200,['service'=>'liturgia-upload-benchmark','maxBytes'=>8000000]);
if(($_SERVER['REQUEST_METHOD']??'')!=='POST')answer(405,['error'=>'POST required']);
if(strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/octet-stream')answer(415,['error'=>'Binary payload required']);
$length=filter_var($_SERVER['CONTENT_LENGTH']??null,FILTER_VALIDATE_INT);
if($length===false||$length<1||$length>8000000)answer(413,['error'=>'Payload must be 1 to 8000000 bytes']);
// Direct peer address only; do not trust forwarded headers. Reserve quota
// before processing the request. Counters expire; no raw IPs are persisted.
try {
 $directory=sys_get_temp_dir().'/liturgia-benchmark-'.substr(hash('sha256',__DIR__),0,24);
 if(!is_dir($directory)&&!@mkdir($directory,0700)&&!is_dir($directory))throw new RuntimeException('Quota store unavailable');
 if(is_link($directory)||!is_writable($directory))throw new RuntimeException('Quota store unavailable');
 $db=new PDO('sqlite:'.$directory.'/quota.sqlite',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $db->exec('PRAGMA busy_timeout=1500');
 $db->exec('CREATE TABLE IF NOT EXISTS quota (bucket INTEGER NOT NULL, peer TEXT NOT NULL, bytes INTEGER NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(bucket,peer))');
 $db->exec('BEGIN IMMEDIATE');
 $bucket=intdiv(time(),600);$peer=hash('sha256',$bucket.'|'.($_SERVER['REMOTE_ADDR']??'unknown'));
 $db->prepare('DELETE FROM quota WHERE bucket < ?')->execute([$bucket-1]);
 $read=$db->prepare('SELECT bytes,requests FROM quota WHERE bucket=? AND peer=?');
 $read->execute([$bucket,$peer]);$row=$read->fetch(PDO::FETCH_ASSOC)?:['bytes'=>0,'requests'=>0];
 $sum=$db->prepare('SELECT COALESCE(SUM(bytes),0) FROM quota WHERE bucket=?');$sum->execute([$bucket]);$total=(int)$sum->fetchColumn();
 if($row['bytes']+$length>64000000||$row['requests']>=20||$total+$length>256000000){$db->exec('ROLLBACK');header('Retry-After: 600');answer(429,['error'=>'Benchmark quota reached; try again later']);}
 $write=$db->prepare('INSERT OR REPLACE INTO quota(bucket,peer,bytes,requests) VALUES(?,?,?,?)');$write->execute([$bucket,$peer,$row['bytes']+$length,$row['requests']+1]);$db->exec('COMMIT');
} catch(Throwable $e){answer(503,['error'=>'Benchmark unavailable']);}
$input=fopen('php://input','rb');if($input===false)answer(400,['error'=>'Missing payload']);
$received=0;
while(!feof($input)&&$received<=$length){$chunk=fread($input,min(65536,$length+1-$received));if($chunk===false||$chunk==='')break;$received+=strlen($chunk);}
fclose($input);
if($received!==$length)answer(400,['error'=>'Incomplete payload']);
answer(200,['receivedBytes'=>$received]);
