import { useState } from 'preact/hooks';
import { requestCodexModels } from './codexModelsSetting';
import { createActionRequestId, postMessageToHost } from './host';

export function WorkspaceModelPicker(props: {label:string;value:string;models:Array<{id:string;label:string}>;disabled?:boolean;allowEmpty?:boolean;onChange:(value:string)=>void}) {
  const [custom, setCustom] = useState(false), [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{message:string;error:boolean}>();
  const manual = custom || !!props.value && !props.models.some(model => model.id === props.value);
  const valid = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(props.value);
  const change = (value:string) => { setResult(undefined); props.onChange(value); };
  const test = async () => {
    if(testing || !valid) return;
    setTesting(true);setResult(undefined);
    try {
      const value = await requestCodexModels((action, _account, payload) => {
        const requestId = createActionRequestId(true);
        postMessageToHost({type:'dashboard:action',action,requestId,payload});
        return requestId;
      }, {operation:'test',model:props.value});
      setResult({message:value.message,error:false});
    } catch(error) { setResult({message:error instanceof Error ? error.message : 'Model access could not be verified.',error:true}); }
    finally { setTesting(false); }
  };
  return <div class="workspace-model-picker">
    <label>{props.label}<select aria-label={props.label} value={manual?'__custom__':props.value} disabled={props.disabled || testing} onChange={event=>{const value=event.currentTarget.value;setCustom(value==='__custom__');if(value!=='__custom__')change(value);}}>
      {props.allowEmpty?<option value="">Require users to choose</option>:null}
      {props.models.map(model=><option value={model.id} key={model.id}>{model.label}</option>)}
      <option value="__custom__">Custom model</option>
    </select></label>
    {manual?<input aria-label={`Custom ${props.label}`} value={props.value} maxLength={128} disabled={props.disabled || testing} placeholder="Model ID" onInput={event=>change(event.currentTarget.value)} />:null}
    <button type="button" disabled={props.disabled || testing || !valid} onClick={()=>void test()}>{testing?'Testing...':'Test model'}</button>
    {result?<p role={result.error?'alert':'status'}>{result.message}</p>:null}
  </div>;
}
