const {authorize}=require('../restreamAuth');
test('cancelled OAuth releases callback port and permits retry',async()=>{
  const controller=new AbortController();
  await expect(authorize({clientId:'test',signal:controller.signal,openExternal:()=>controller.abort()})).rejects.toThrow('cancelled');
  const next=new AbortController();
  await expect(authorize({clientId:'test',signal:next.signal,openExternal:()=>next.abort()})).rejects.toThrow('cancelled');
});
