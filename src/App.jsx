import React, { useEffect, useRef, useState } from 'react'
import Tesseract from 'tesseract.js'
import './index.css'

function cleanLine(s){
  if(!s) return ''
  s = s.replace(/[\u200E\u200F\u202A-\u202E]/g,'')
  s = s.replace(/[©#@*+=~^`"“”'’\[\]\(\)<>]/g,' ')
  s = s.replace(/[|،:؛•·]/g,' | ')
  s = s.replace(/[^\u0600-\u06FF0-9A-Za-z\-\|\s]/g,' ')
  s = s.replace(/\s+/g,' ').trim()
  return s
}

function fixCodeToken(tok){
  if(!tok) return ''
  let t = tok.toString().trim()
  if(/[0-9]/.test(t)){
    t = t.replace(/[Oo]/g,'0')
    t = t.replace(/[Il]/g,'1')
  }
  t = t.toUpperCase().replace(/\s+/g,'').replace(/[^A-Z0-9\-]/g,'')
  const mapping = {'DAT':'DA1','D4T':'DA1','D41':'DA1','D.A.T':'DA1'}
  if(mapping[t]) return mapping[t]
  const m = t.match(/^([A-Z]{1,3})[-]?(\d{1,4})$/)
  if(m) return m[1] + '-' + m[2]
  return t
}

function parseNameCode(line){
  const t = cleanLine(line)
  if(!t) return {name:'', code:''}
  let m = t.match(/^(.+?)\s*\|\s*([A-Za-z0-9\-\s]+)$/)
  if(m){ return {name:m[1].trim(), code:fixCodeToken(m[2])} }
  m = t.match(/^(.+?)\s+([A-Za-z]{0,3}-?\d{1,4})$/)
  if(m) return {name:m[1].trim(), code:fixCodeToken(m[2])}
  m = t.match(/^([A-Za-z]{0,3}-?\d{1,4})\s+(.+)$/)
  if(m) return {name:m[2].trim(), code:fixCodeToken(m[1])}
  const parts = t.split(' ')
  const last = parts[parts.length-1]
  if(/^[A-Za-z0-9\-]{1,6}$/.test(last) && parts.length>1){
    return {name:parts.slice(0,-1).join(' ').trim(), code:fixCodeToken(last)}
  }
  return {name:t.trim(), code:''}
}

async function ocrExtract(blob){
  const { data } = await Tesseract.recognize(blob, 'ara+eng', { logger: m => {} })
  const lines = (data.text||'').split('\n').map(cleanLine).filter(Boolean)
  return lines
}

function preprocessImage(file){
  return new Promise((resolve,reject)=>{
    const img=new Image()
    const url=URL.createObjectURL(file)
    img.onload=()=>{
      const maxW=1800
      let w=img.width, h=img.height
      if(w>maxW){ h=Math.round(h*(maxW/w)); w=maxW }
      const c=document.createElement('canvas'); c.width=w; c.height=h
      const ctx=c.getContext('2d')
      ctx.drawImage(img,0,0,w,h)
      const imgData=ctx.getImageData(0,0,w,h)
      const d=imgData.data
      const contrast=1.5, bright=16
      for(let i=0;i<d.length;i+=4){
        const g=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2]
        let v=(g-128)*contrast+128+bright; v=Math.max(0,Math.min(255,v))
        d[i]=d[i+1]=d[i+2]=v
      }
      ctx.putImageData(imgData,0,0)
      c.toBlob(b=>{ URL.revokeObjectURL(url); resolve(b) },'image/png',0.95)
    }
    img.onerror=e=>{ URL.revokeObjectURL(url); reject(e) }
    img.src=url
  })
}

export default function App(){
  const [recipient, setRecipient] = useState('')
  const [deputy, setDeputy] = useState('')
  const [errors, setErrors] = useState({})
  const [units, setUnits] = useState([])
  const [finalText, setFinalText] = useState('')
  const [busy, setBusy] = useState(false)
  const dropRef = useRef(null)

  useEffect(()=>{
    const theme = localStorage.getItem('theme') || 'light'
    document.documentElement.classList.toggle('dark', theme==='dark')
  },[])
  function toggleTheme(){
    const isDark=document.documentElement.classList.toggle('dark')
    localStorage.setItem('theme', isDark?'dark':'light')
  }

  function onFileChange(e){
    const f = e.target.files?.[0]; if(f){ runOCR(f) }
  }
  useEffect(()=>{
    function onPaste(e){
      const items = e.clipboardData?.items || []
      for(const it of items){
        if(it.type?.startsWith('image/')){
          const f = it.getAsFile()
          runOCR(f)
          e.preventDefault(); break
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return ()=> window.removeEventListener('paste', onPaste)
  },[])
  useEffect(()=>{
    const el = dropRef.current; if(!el) return
    const prevent=e=>{ e.preventDefault(); e.stopPropagation() }
    const drop=e=>{ prevent(e); const f=e.dataTransfer?.files?.[0]; if(f) runOCR(f) }
    el.addEventListener('dragover', prevent); el.addEventListener('dragenter', prevent); el.addEventListener('drop', drop)
    return ()=>{ el.removeEventListener('dragover', prevent); el.removeEventListener('dragenter', prevent); el.removeEventListener('drop', drop) }
  },[])

  async function runOCR(file){
    try{
      setBusy(true)
      const pre = await preprocessImage(file)
      const lines = await ocrExtract(pre)
      const parsed = []
      for(const ln of lines){
        if(!/[\u0600-\u06FF\u0621-\u064A]/.test(ln) && !/[A-Za-z0-9]/.test(ln)) continue
        const {name, code} = parseNameCode(ln)
        if(!name) continue
        let status = 'في الميدان'
        const lower = ln.toLowerCase()
        if(lower.includes('مشغول')) status='مشغول'
        else if(lower.includes('خارج')) status='خارج الخدمة'
        parsed.push({ name, code, status })
      }
      const seen=new Set(), uniq=[]
      for(const p of parsed){
        const key=(p.name+'|'+p.code).trim()
        if(!seen.has(key)){ seen.add(key); uniq.push(p) }
      }
      setUnits(uniq)
    }catch(e){
      console.error(e)
      alert('تعذّر استخراج النص — جرّب صورة أوضح أو عدّل القائمة يدوياً.')
    }finally{
      setBusy(false)
    }
  }

  function setUnit(i, field, value){
    const cp=[...units]; cp[i][field]=value; setUnits(cp)
  }
  function addUnit(){ setUnits([...units, {name:'', code:'', status:'في الميدان'}]) }
  function removeUnit(i){ const cp=[...units]; cp.splice(i,1); setUnits(cp) }

  function generate(){
    const errs={}
    if(!recipient.trim()) errs.recipient='يجب عليك كتابة الاسم مع كود'
    if(!deputy.trim()) errs.deputy='يجب عليك كتابة الاسم مع كود'
    setErrors(errs)
    if(Object.keys(errs).length) return

    const recName = recipient.split('|')[0].trim()
    const filtered = units.filter(u => u.name.trim() && u.name.trim() !== recName)

    const field = filtered.filter(u => u.status !== 'خارج الخدمة')
    const oos = filtered.filter(u => u.status === 'خارج الخدمة')

    const linesField = field.map(u => `${u.name}${u.code ? ' | ' + u.code : ''}${u.status==='مشغول' ? ' (مشغول)' : ''}`).join('\n')
    const linesOOS = oos.map(u => `${u.name}${u.code ? ' | ' + u.code : ''}`).join('\n')

    const out = `📌 استلام العمليات 📌

المستلم : ${recipient}

النائب : ${deputy}

عدد و اسماء الوحدات الاسعافيه في الميدان :{${field.length + 1}}
${linesField ? linesField + '\n' : ''}
خارج الخدمة : (${oos.length})
${linesOOS ? linesOOS + '\n' : ''}

🎙️ تم استلام العمليات و جاهزون للتعامل مع البلاغات

الملاحظات : تحديث`
    setFinalText(out)
  }

  return (
    <div className="container">
      <div className="header">
        <img src="/logo-left.png" className="logo left" alt="logo left" />
        <div className="title">تحديث مركز العمليات للصحة</div>
        <img src="/logo-right.png" className="logo right" alt="logo right" />
      </div>

      <div className="toolbar">
        <button className="btn-toggle" onClick={toggleTheme}>وضع داكن/فاتح</button>
        <label className="btn" style={{cursor:'pointer'}}>
          اختيار صورة
          <input type="file" accept="image/*" style={{display:'none'}} onChange={onFileChange} />
        </label>
      </div>

      <div className="card grid">
        <div>
          <div className="row">
            <div>
              <label className="label">المستلم</label>
              <input className="input" placeholder="الاسم | الكود" value={recipient} onChange={e=>setRecipient(e.target.value)} />
              {errors.recipient && <div className="errorText">{errors.recipient}</div>}
            </div>
            <div>
              <label className="label">النائب</label>
              <input className="input" placeholder="الاسم | الكود" value={deputy} onChange={e=>setDeputy(e.target.value)} />
              {errors.deputy && <div className="errorText">{errors.deputy}</div>}
            </div>
          </div>

          <div ref={dropRef} className="drop" style={{marginTop:10}}>
            اسحب وأفلت صورة هنا، أو الصقها بـ Ctrl+V
          </div>

          <div style={{marginTop:12}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
              <div className="label">القائمة (اضبط الاسم/الكود/الحالة):</div>
              <button className="btn violet" onClick={addUnit}>إضافة سطر جديد</button>
            </div>
            <div className="list">
              {units.map((u,i)=>(
                <div className="item" key={i}>
                  <input className="input" value={u.name} onChange={e=>setUnit(i,'name',e.target.value)} />
                  <input className="input" value={u.code} onChange={e=>setUnit(i,'code',e.target.value)} placeholder="كود" />
                  <select className="select" value={u.status} onChange={e=>setUnit(i,'status',e.target.value)}>
                    <option>في الميدان</option>
                    <option>مشغول</option>
                    <option>خارج الخدمة</option>
                  </select>
                  <button className="btn" onClick={()=>removeUnit(i)}>حذف</button>
                </div>
              ))}
            </div>
          </div>

          <div style={{marginTop:12, display:'flex', gap:10, flexWrap:'wrap'}}>
            <button className="btn violet" onClick={generate}>{busy ? 'جاري التحليل…' : 'توليد النص النهائي'}</button>
            <button className="btn" onClick={()=>{ navigator.clipboard.writeText(finalText || ''); }}>نسخ النتيجة</button>
          </div>
        </div>

        <div>
          <div className="section">
            <div className="label">النتيجة النهائية</div>
            <div className="finalBox">{finalText || 'النتيجة ستظهر هنا…'}</div>
            <div className="small" style={{marginTop:8}}>المستلم يُحتسب ضمن العدد ولا يُعرض ضمن قائمة الميدان.</div>
          </div>
        </div>
      </div>
    </div>
  )
}