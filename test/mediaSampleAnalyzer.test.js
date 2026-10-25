'use strict';
const {summarizeVideoPackets}=require('../mediaSampleAnalyzer');

test('healthy 30 FPS stream with 2-second keyframe spacing has no timestamp regressions',()=>{
 const packets=Array.from({length:300},(_,i)=>({
   pts_time:String(i/30),dts_time:String(i/30),flags:i%60===0?'K_':'__'
 }));
 const report=summarizeVideoPackets(packets);
 expect(report.keyframes).toBe(5);
 expect(report.maximumKeyframeGapSeconds).toBe(2);
 expect(report.timestampRegressions).toBe(0);
 expect(report.missingTimestamps).toBe(0);
});
test('detects backtracking timestamps and irregular keyframe intervals',()=>{
 const packets=[
  {pts_time:'0',dts_time:'0',flags:'K_'},
  {pts_time:'1',dts_time:'1',flags:'__'},
  {pts_time:'4',dts_time:'0.5',flags:'K_'},
  {pts_time:'5',dts_time:'5',flags:'__'},
  {flags:'__'}
 ];
 const report=summarizeVideoPackets(packets);
 expect(report.timestampRegressions).toBe(1);
 expect(report.maximumKeyframeGapSeconds).toBe(4);
 expect(report.missingTimestamps).toBe(1);
});
