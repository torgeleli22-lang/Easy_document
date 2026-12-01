/** 브라우저 안에서 만든 파일을 내려받습니다. 서버를 거치지 않습니다 */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  // 문서에 붙이지 않고 클릭하면 브라우저가 download 속성을 무시하고 파일명이 "download"로 떨어집니다.
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // 내려받기가 시작되기 전에 주소를 거둬들이면 파일이 비어버립니다.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
