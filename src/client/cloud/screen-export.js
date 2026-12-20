import {workbookBytes} from "./xlsx.js";

export const exportButton = id => '<button type="button" class="secondary" id="'+id+'">엑셀 내보내기</button>';
export const rangeName = (from,to) => from || to ? (from || "처음")+"_"+(to || "현재까지") : "전체";
export async function collectRows(api,path,params,valid) {
  const q = new URLSearchParams(params), rows = [], seen = new Set();
  q.set("limit","100"); q.delete("cursor");
  let revision;
  while (valid()) {
    const result = await api(path+"?"+q);
    if (revision !== undefined && result.revision !== undefined && result.revision !== revision)
      throw Error("기록이 바뀌었습니다. 다시 내보내 주세요.");
    revision ??= result.revision;
    for (const row of result.data) rows.push(row);
    const next = result.nextCursor;
    if (!next) return rows;
    if (seen.has(next)) throw Error("전체 기록을 불러오지 못했습니다. 다시 시도해 주세요.");
    seen.add(next); q.set("cursor",next);
  }
  return [];
}
export const tab = (name,headers,rows,values) => ({name,rows:[headers,...rows.map(values)]});
export function bindExport(button,{valid,status,prepare}) {
  let link, url, running=false;
  button.clearExport = () => {
    if (url) URL.revokeObjectURL(url);
    link?.remove();
    link = url = undefined;
  };
  button.onclick = async () => {
    if (running) return;
    running=true;
    button.disabled=true;
    button.clearExport();
    try {
      status("엑셀 파일을 준비하고 있습니다.");
      const file = await prepare();
      if (!file || !valid() || !button.isConnected) return;
      const fileUrl = URL.createObjectURL(new Blob([workbookBytes(file.sheets)],{
        type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }));
      const fallback = document.createElement("a");
      fallback.textContent = "엑셀 파일 받기";
      fallback.className = "text-button";
      fallback.href = fileUrl;
      fallback.download = file.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,"-").slice(0,180)+".xlsx";
      button.after(fallback);
      link = fallback; url = fileUrl;
      fallback.click();
      setTimeout(()=>{URL.revokeObjectURL(fileUrl);fallback.remove();},300000);
      status("엑셀 파일을 준비했습니다. 다운로드가 시작되지 않으면 ‘엑셀 파일 받기’를 눌러 주세요.");
    } catch(e) {
      if (valid() && button.isConnected) status(e.message || "엑셀 파일을 만들 수 없습니다.",true);
    } finally { running=false; button.disabled=false; }
  };
}

