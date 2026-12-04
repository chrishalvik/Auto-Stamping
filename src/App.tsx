import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, Check, ChevronLeft, ChevronRight, CircleHelp, FileImage, FileText, GripVertical, LockKeyhole, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { clampStampCenter, createSeamSlices, exportStamped, getSeamMetrics, loadDocument, renderPage, stampAsPng, stampWidthForPage, type Placement, type SeamPosition, type SourceDoc } from './document';
import { deleteStamp, getSavedStamp, saveStamp } from './stampStore';
import channelsMark from './assets/wechat-channels-mark.svg';

type Stamp = Awaited<ReturnType<typeof stampAsPng>>;

function App() {
  const [doc, setDoc] = useState<SourceDoc | null>(null);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const [stampSource, setStampSource] = useState<Blob | null>(null);
  const [removeLightBackground, setRemoveLightBackground] = useState(true);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [stampSize, setStampSize] = useState(96);
  const [seam, setSeam] = useState(false);
  const [seamPositions, setSeamPositions] = useState<Record<number, SeamPosition>>({});
  const [slices, setSlices] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [draftFiles, setDraftFiles] = useState<File[]>([]);
  const [draftPreviews, setDraftPreviews] = useState<string[]>([]);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const docInput = useRef<HTMLInputElement>(null);
  const stampInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stampDrag = useRef<{ index: number; pointerId: number; offsetX: number; offsetY: number } | null>(null);
  const seamDrag = useRef<{ pointerId: number; page: number; offsetX: number; offsetY: number } | null>(null);
  const draggedFileIndex = useRef<number | null>(null);

  useEffect(() => {
    getSavedStamp().then(blob => { if (blob) setStampSource(blob); }).catch(() => setNotice('无法读取已保存的印章，请重新导入'));
  }, []);

  useEffect(() => {
    if (!stampSource) return;
    let active = true;
    stampAsPng(stampSource, removeLightBackground).then(next => {
      if (!active) { URL.revokeObjectURL(next.url); return; }
      setStamp(previous => { if (previous) URL.revokeObjectURL(previous.url); return next; });
    }).catch(error => { if (active) setError(error instanceof Error ? error.message : '印章处理失败'); });
    return () => { active = false; };
  }, [stampSource, removeLightBackground]);

  useEffect(() => {
    if (!doc || !canvas.current) return;
    let cancelled = false;
    const target = canvas.current;
    renderPage(doc, pageIndex, target).catch(e => { if (!cancelled) setError(`预览失败：${e.message}`); });
    return () => { cancelled = true; };
  }, [doc, pageIndex]);

  useEffect(() => {
    if (!stamp || !doc || doc.pages.length < 2) { setSlices([]); return; }
    createSeamSlices(stamp.url, doc.pages.length).then(setSlices).catch(() => setError('骑缝章预览生成失败'));
  }, [stamp, doc]);

  useEffect(() => {
    const urls = draftFiles.map(file => file.type.startsWith('image/') ? URL.createObjectURL(file) : '');
    setDraftPreviews(urls);
    return () => urls.forEach(url => { if (url) URL.revokeObjectURL(url); });
  }, [draftFiles]);

  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (event: DragEvent) => { if (hasFiles(event)) { event.preventDefault(); setDropActive(true); } };
    const onDragLeave = (event: DragEvent) => { if (!event.relatedTarget) setDropActive(false); };
    const onDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault(); setDropActive(false);
      queueDocFiles(Array.from(event.dataTransfer.files), showImportDialog);
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.items ?? []).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter((file): file is File => !!file);
      if (!files.length) return;
      event.preventDefault(); queueDocFiles(files, showImportDialog);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && showImportDialog) cancelImport(); };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('dragover', onDragOver); window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop); window.removeEventListener('paste', onPaste); window.removeEventListener('keydown', onKeyDown);
    };
  }, [showImportDialog, draftFiles]);

  function queueDocFiles(files: File[] | FileList | null, append = showImportDialog) {
    const incoming = Array.from(files ?? []);
    if (!incoming.length) return;
    const combined = append ? [...draftFiles, ...incoming] : incoming;
    const isPdf = (file: File) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (combined.some(file => !isPdf(file) && !file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name))) {
      setError('请选择 PDF 或图片文件'); return;
    }
    if (combined.some(isPdf) && combined.length > 1) {
      setError('一次只能处理一个 PDF，或多张图片'); return;
    }
    setDraftFiles(combined); setShowImportDialog(true); setDropActive(false); setError(''); setNotice('');
    if (docInput.current) docInput.current.value = '';
  }

  function cancelImport() {
    setShowImportDialog(false); setDraftFiles([]); setDropActive(false); setError('');
  }

  function moveDraftFile(index: number, nextIndex: number) {
    if (nextIndex < 0 || nextIndex >= draftFiles.length || index === nextIndex) return;
    setDraftFiles(previous => {
      const reordered = [...previous];
      const [file] = reordered.splice(index, 1);
      reordered.splice(nextIndex, 0, file);
      return reordered;
    });
  }

  async function confirmDoc() {
    if (!draftFiles.length) return;
    setError(''); setLoading(true);
    try {
      const next = await loadDocument(draftFiles);
      if (doc?.kind === 'images') doc.pages.forEach(p => p.imageUrl && URL.revokeObjectURL(p.imageUrl));
      setDoc(next); setPlacements([]); setPageIndex(0); setSeam(false); setSeamPositions({});
      setShowImportDialog(false); setDraftFiles([]);
    } catch (e) { setError(e instanceof Error ? e.message : '文件读取失败'); }
    finally { setLoading(false); if (docInput.current) docInput.current.value = ''; }
  }

  async function chooseStamp(file: File | undefined) {
    if (!file) return;
    setError('');
    if (!file.type.startsWith('image/')) { setError('请选择 PNG、JPG 或其他常见图片格式的印章'); return; }
    try {
      await saveStamp(file);
      setStampSource(file); setNotice('印章已保存在当前设备的浏览器中');
    } catch { setError('印章读取或保存失败，请检查浏览器存储权限'); }
    finally { if (stampInput.current) stampInput.current.value = ''; }
  }

  async function removeStamp() {
    try { await deleteStamp(); } catch { setError('删除保存的印章失败'); return; }
    if (stamp) URL.revokeObjectURL(stamp.url);
    setStampSource(null);
    setStamp(null); setPlacements([]); setSeam(false); setNotice('已从当前设备删除印章');
  }

  function addPlacement(event: React.MouseEvent<HTMLDivElement>) {
    if (!doc || !stamp) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const page = doc.pages[pageIndex];
    const width = stampWidthForPage(stampSize, page.width, page.height, stamp.height / stamp.width);
    const center = clampStampCenter((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, page.width, page.height, width, width * stamp.height / stamp.width);
    setPlacements(prev => [...prev, { page: pageIndex, ...center }]);
    setNotice(`已在第 ${pageIndex + 1} 页添加普通章`);
  }

  function startStampDrag(index: number, event: React.PointerEvent<HTMLDivElement>) {
    if (!doc || !stamp || (event.target as Element).closest('button')) return;
    event.preventDefault(); event.stopPropagation();
    const layer = event.currentTarget.parentElement!.getBoundingClientRect();
    const stampRect = event.currentTarget.getBoundingClientRect();
    stampDrag.current = {
      index, pointerId: event.pointerId,
      offsetX: (event.clientX - (stampRect.left + stampRect.width / 2)) / layer.width,
      offsetY: (event.clientY - (stampRect.top + stampRect.height / 2)) / layer.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add('dragging');
  }

  function moveStamp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = stampDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || !doc || !stamp) return;
    event.preventDefault(); event.stopPropagation();
    const layer = event.currentTarget.parentElement!.getBoundingClientRect();
    const page = doc.pages[pageIndex];
    const width = stampWidthForPage(stampSize, page.width, page.height, stamp.height / stamp.width);
    const center = clampStampCenter(
      (event.clientX - layer.left) / layer.width - drag.offsetX,
      (event.clientY - layer.top) / layer.height - drag.offsetY,
      page.width, page.height, width, width * stamp.height / stamp.width,
    );
    setPlacements(previous => previous.map((placement, index) => index === drag.index ? { ...placement, ...center } : placement));
  }

  function stopStampDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (stampDrag.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    stampDrag.current = null;
    event.currentTarget.classList.remove('dragging');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function startSeamDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!doc || !stamp || !seamMetrics) return;
    event.preventDefault(); event.stopPropagation();
    const layer = event.currentTarget.parentElement!.getBoundingClientRect();
    seamDrag.current = {
      pointerId: event.pointerId, page: pageIndex,
      offsetX: (event.clientX - layer.left) / layer.width - seamMetrics.centerX,
      offsetY: (event.clientY - layer.top) / layer.height - seamMetrics.centerY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add('dragging');
  }

  function moveSeam(event: React.PointerEvent<HTMLDivElement>) {
    const drag = seamDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.page !== pageIndex) return;
    event.preventDefault(); event.stopPropagation();
    const layer = event.currentTarget.parentElement!.getBoundingClientRect();
    setSeamPositions(previous => ({ ...previous, [drag.page]: {
      x: (event.clientX - layer.left) / layer.width - drag.offsetX,
      y: (event.clientY - layer.top) / layer.height - drag.offsetY,
    } }));
  }

  function stopSeamDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (seamDrag.current?.pointerId !== event.pointerId) return;
    event.stopPropagation(); seamDrag.current = null;
    event.currentTarget.classList.remove('dragging');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  async function download() {
    if (!doc || !stamp || (!placements.length && !seam)) return;
    setExporting(true); setError('');
    try {
      const bytes = await exportStamped(doc, stamp.bytes, stamp.width, stamp.height, placements, stampSize, seam, slices, seamPositions);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${doc.name.replace(/\.[^.]+$/, '')}_已盖章.pdf`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice('已生成盖章 PDF，请查看浏览器的下载记录');
    } catch (e) { setError(`导出失败：${e instanceof Error ? e.message : '未知错误'}`); }
    finally { setExporting(false); }
  }

  const activePage = doc?.pages[pageIndex];
  const seamMetrics = doc && activePage && stamp ? getSeamMetrics(activePage.width, activePage.height, stampSize, stamp.height / stamp.width, doc.pages.length, seamPositions[pageIndex]) : null;
  const currentPlacements = placements.map((p, index) => ({ ...p, index })).filter(p => p.page === pageIndex);
  function placementStyle(placement: Placement): React.CSSProperties {
    if (!activePage || !stamp) return {};
    const width = stampWidthForPage(stampSize, activePage.width, activePage.height, stamp.height / stamp.width);
    const center = clampStampCenter(placement.x, placement.y, activePage.width, activePage.height, width, width * stamp.height / stamp.width);
    return { left: `${center.x * 100}%`, top: `${center.y * 100}%`, width: `${width / activePage.width * 100}%`, aspectRatio: `${stamp.width} / ${stamp.height}` };
  }
  const canDownload = !!doc && !!stamp && (placements.length > 0 || (seam && doc.pages.length > 1)) && (!seam || slices.length === doc.pages.length);

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">印</div><div><strong>印章工坊</strong><span>LOCAL SEAL STUDIO</span></div></div>
      <div className="topbar-right"><div className="privacy-pill"><LockKeyhole size={14}/> 文件仅在当前设备处理</div><button className="help-link" onClick={() => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' })}><CircleHelp size={17}/> 使用说明</button></div>
    </header>

    <main>
      <div className="intro"><div className="eyebrow"><span className="eyebrow-line"/> 简单、安全、随时可用</div><h1>为每一份合同，<br/><em>盖上恰好的印章。</em></h1><p>上传文件，选好盖章位置，一键导出。多页文件还可自动添加骑缝章。</p></div>

      <div className="workflow">
        <aside className="sidebar">
          <section className="panel step-panel">
            <div className="section-title"><span className="step-number">01</span><div><h2>添加文件</h2><p>支持 PDF、PNG、JPG 等图片</p></div></div>
            <input ref={docInput} type="file" accept=".pdf,application/pdf,image/*" multiple hidden onChange={e => queueDocFiles(e.target.files)}/>
            <button className={`upload-zone ${doc ? 'filled' : ''}`} onClick={() => docInput.current?.click()} disabled={loading}>
              <span className="upload-icon">{doc ? <FileText size={22}/> : <Upload size={23}/>}</span>
              <strong>{loading ? '正在读取文件…' : doc ? doc.name : '点击选择文件'}</strong>
              <small>{doc ? `${doc.pages.length} 页 · 点击更换文件` : '点击、拖入或 Ctrl+V 粘贴文件'}</small>
            </button>
          </section>

          <section className="panel step-panel">
            <div className="section-title"><span className="step-number">02</span><div><h2>选择印章</h2><p>只保存在这台设备上</p></div></div>
            <input ref={stampInput} type="file" accept="image/*" hidden onChange={e => chooseStamp(e.target.files?.[0])}/>
            {stamp ? <div className="saved-stamp"><div className="stamp-thumb"><img src={stamp.url} alt="已保存的印章"/></div><div className="saved-label"><strong>我的公司印章</strong><small><Check size={12}/> 已保存在本机</small></div><button aria-label="删除印章" title="删除印章" className="icon-button" onClick={removeStamp}><Trash2 size={16}/></button></div> : <button className="add-stamp" onClick={() => stampInput.current?.click()}><Plus size={19}/> 导入印章图片</button>}
            {stamp && <button className="text-button" onClick={() => stampInput.current?.click()}><RotateCcw size={14}/> 更换印章</button>}
            {stampSource && <label className="background-control"><input type="checkbox" checked={removeLightBackground} onChange={e => setRemoveLightBackground(e.target.checked)}/><span>去除浅色底和棋盘格</span></label>}
            <p className="hint">导入后可预览透明效果；若印章本身有浅色细节，可关闭去底色。</p>
          </section>

          <section className="panel step-panel settings-panel">
            <div className="section-title"><span className="step-number">03</span><div><h2>盖章设置</h2><p>调整普通章与骑缝章</p></div></div>
            <div className="setting-row"><div><strong>印章大小</strong><span>普通章与骑缝章同步缩放</span></div><b>{stampSize} pt</b></div>
            <input className="size-slider" type="range" min="48" max="480" step="4" value={stampSize} onChange={e => setStampSize(Number(e.target.value))} aria-label="印章大小"/>
            <div className="slider-labels"><span>小</span><span>大</span></div>
            <div className="divider"/>
            <label className={`toggle-row ${!doc || doc.pages.length < 2 ? 'disabled' : ''}`}><div><strong>自动添加骑缝章</strong><span>默认在每页右侧，可逐页自由移动</span></div><input type="checkbox" checked={seam} disabled={!doc || doc.pages.length < 2 || !stamp} onChange={e => setSeam(e.target.checked)}/><span className="switch"/></label>
            {seam && seamMetrics && <div className="seam-position-control"><label>第 {pageIndex + 1} 页骑缝章</label><small>直接拖动本页切片，可在页面内自由移动；其他页保持原位。</small><button type="button" onClick={() => setSeamPositions(previous => { const next = { ...previous }; delete next[pageIndex]; return next; })}>本页恢复默认位置</button></div>}
            {doc && doc.pages.length < 2 && <p className="hint">骑缝章适用于两页及以上的文件。</p>}
          </section>

          <button className="download-button" disabled={!canDownload || exporting} onClick={download}><ArrowDownToLine size={19}/>{exporting ? '正在生成 PDF…' : '导出盖章文件'}</button>
          <p className="download-hint">导出为 PDF · 文件不会上传</p>
        </aside>

        <section className="preview-panel">
          <div className="preview-header"><div><span className="preview-overline">DOCUMENT PREVIEW</span><h2>文件预览</h2></div><div className="preview-status"><span className="status-dot"/>{doc ? '本地预览中' : '等待文件'}</div></div>
          <div className={`preview-body ${!doc ? 'empty' : ''}`}>
            {!doc ? <div className="empty-state"><div className="empty-art"><div className="empty-page page-back"/><div className="empty-page page-front"><div className="fake-lines"><i/><i/><i/><i/></div><div className="fake-seal">印</div></div><Sparkles className="sparkle" size={24}/></div><h3>从一份文件开始</h3><p>选择文件后，就能在这里预览并指定盖章位置。</p><button onClick={() => docInput.current?.click()}><Plus size={17}/> 选择文件</button></div> : <div className="paper-area"><div className="paper" style={{ aspectRatio: `${activePage!.width} / ${activePage!.height}` }}><canvas ref={canvas} className="pdf-canvas"/><div className={`click-layer ${stamp ? 'ready' : ''}`} onClick={addPlacement} title={stamp ? '点击添加普通章' : '请先导入印章'}>
              {stamp && currentPlacements.map(p => <div className="placed-stamp" key={p.index} style={placementStyle(p)} onClick={e => e.stopPropagation()} onPointerDown={e => startStampDrag(p.index, e)} onPointerMove={moveStamp} onPointerUp={stopStampDrag} onPointerCancel={stopStampDrag}><img src={stamp.url} alt="普通章预览" draggable={false}/><button title="移除此章" aria-label="移除此章" onPointerDown={e => e.stopPropagation()} onClick={() => setPlacements(prev => prev.filter((_, i) => i !== p.index))}><X size={13}/></button></div>)}
              {seam && stamp && slices[pageIndex] && seamMetrics && <><img className="seam-preview" src={slices[pageIndex]} alt="骑缝章切片预览" draggable={false} style={{ width: `${seamMetrics.sliceWidth / activePage!.width * 100}%`, height: `${seamMetrics.height / activePage!.height * 100}%`, left: `${seamMetrics.centerX * 100}%`, top: `${seamMetrics.centerY * 100}%` }}/><div className="seam-drag-zone" role="group" tabIndex={0} aria-label={`第 ${pageIndex + 1} 页骑缝章位置，方向键可移动`} style={{ width: `max(30px, ${seamMetrics.sliceWidth / activePage!.width * 100}%)`, height: `${seamMetrics.height / activePage!.height * 100}%`, left: `${seamMetrics.centerX * 100}%`, top: `${seamMetrics.centerY * 100}%` }} onPointerDown={startSeamDrag} onPointerMove={moveSeam} onPointerUp={stopSeamDrag} onPointerCancel={stopSeamDrag} onClick={e => e.stopPropagation()} onKeyDown={e => { const delta = { ArrowUp: [0, -0.01], ArrowDown: [0, 0.01], ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0] }[e.key] as [number, number] | undefined; if (delta) { e.preventDefault(); setSeamPositions(previous => ({ ...previous, [pageIndex]: { x: seamMetrics.centerX + delta[0], y: seamMetrics.centerY + delta[1] } })); } }}><span className="seam-grip"><GripVertical size={14}/></span></div></>}
            </div></div><div className="paper-tip"><span className="tip-dot"/>{stamp ? (seam ? '拖动普通章调整位置；本页骑缝章可自由拖动' : '点击空白处添加普通章，拖动印章调整位置') : '先导入印章，再点击纸张指定位置'}</div></div>}
          </div>
          <div className="preview-footer"><div className="page-control"><button disabled={!doc || pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)} aria-label="上一页"><ChevronLeft size={19}/></button><span>{doc ? `${pageIndex + 1} / ${doc.pages.length} 页` : '— / — 页'}</span><button disabled={!doc || pageIndex >= doc.pages.length - 1} onClick={() => setPageIndex(pageIndex + 1)} aria-label="下一页"><ChevronRight size={19}/></button></div><span className="preview-meta">{doc ? `${placements.length} 个普通章${seam ? ' · 已开启骑缝章' : ''}` : 'PDF · 图片'}</span></div>
        </section>
      </div>

      {dropActive && !showImportDialog && <div className="drop-overlay" aria-hidden="true"><Upload size={30}/><strong>松开即可添加文件</strong><span>支持 PDF 或多张图片</span></div>}

      {showImportDialog && <div className="import-overlay"><section className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="import-heading"><div><span className="preview-overline">FILE IMPORT</span><h2 id="import-title">确认文件和顺序</h2></div><button className="icon-button" aria-label="关闭导入窗口" onClick={cancelImport}><X size={20}/></button></div><p className="import-description">删除误选的图片，拖动列表调整页序；也可继续添加或粘贴文件。</p><div className="file-queue" aria-label="待导入文件列表">{draftFiles.map((file, index) => <div className="file-row" key={`${file.name}-${file.lastModified}-${index}`} draggable={draftFiles.length > 1} onDragStart={event => { draggedFileIndex.current = index; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); }} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = draggedFileIndex.current === null ? 'copy' : 'move'; }} onDrop={event => { if (draggedFileIndex.current === null && event.dataTransfer.files.length) return; event.preventDefault(); event.stopPropagation(); const from = draggedFileIndex.current; if (from !== null) moveDraftFile(from, index); draggedFileIndex.current = null; }} onDragEnd={() => { draggedFileIndex.current = null; }}><span className="file-grip" aria-hidden="true"><GripVertical size={17}/></span><span className="file-thumb">{draftPreviews[index] ? <img src={draftPreviews[index]} alt=""/> : <FileText size={19}/>}</span><span className="file-info"><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · {file.type === 'application/pdf' ? 'PDF' : '图片'} · 第 {index + 1} 页</small></span><span className="file-actions"><button aria-label={`上移 ${file.name}`} disabled={index === 0} onClick={() => moveDraftFile(index, index - 1)}><ArrowUp size={15}/></button><button aria-label={`下移 ${file.name}`} disabled={index === draftFiles.length - 1} onClick={() => moveDraftFile(index, index + 1)}><ArrowDown size={15}/></button><button aria-label={`删除 ${file.name}`} onClick={() => setDraftFiles(previous => previous.filter((_, item) => item !== index))}><Trash2 size={15}/></button></span></div>)}</div>{!draftFiles.some(file => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) && <button className="import-more" onClick={() => docInput.current?.click()}><Plus size={16}/> 添加更多图片</button>}<div className="import-footer"><span>{draftFiles.length ? `已选择 ${draftFiles.length} 个文件` : '还没有选择文件'}</span><div><button className="import-cancel" onClick={cancelImport}>取消</button><button className="import-confirm" disabled={!draftFiles.length || loading} onClick={confirmDoc}>{loading ? '正在读取…' : '确认导入'}</button></div></div></section></div>}

      {(error || notice) && <div className={`toast ${error ? 'error' : ''}`} role="status">{error || notice}<button onClick={() => { setError(''); setNotice(''); }} aria-label="关闭提示"><X size={15}/></button></div>}

      <section id="how-it-works" className="how-section"><div className="how-head"><div><span className="eyebrow">HOW IT WORKS</span><h2>三步，完成盖章</h2></div><p>整个过程都在浏览器中完成，合同内容不离开你的设备。</p></div><div className="how-grid"><div><span className="how-icon"><FileText size={21}/></span><b>01 / 上传合同</b><p>导入 PDF，或一次选多张图片合成一个文件。</p></div><div><span className="how-icon"><FileImage size={21}/></span><b>02 / 放置印章</b><p>点击预览页选位置，多页可开启右侧骑缝章。</p></div><div><span className="how-icon"><ShieldCheck size={21}/></span><b>03 / 本地导出</b><p>生成新的 PDF，原始文件和印章不会上传。</p></div></div></section>
      <footer><div>工具设计：Chris.H（<img className="channels-mark" src={channelsMark} alt="视频号"/>普通人的AI翻译官） <span>·</span> <a href="https://www.nijianghu.com" target="_blank" rel="noopener noreferrer">nijianghu.com</a></div><span className="footer-right">章图像叠加，不包含数字签名验证</span></footer>
    </main>
  </div>;
}

export default App;
