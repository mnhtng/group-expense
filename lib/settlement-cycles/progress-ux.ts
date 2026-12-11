/** Read-only UX projection, not the cycle completion predicate. */
type Member={id:string;name:string;blocked:boolean;pending:boolean;proposal:boolean;dispute:boolean};
export function summarizeMemberProgress(rows:readonly Member[],hasSnapshot:boolean){
  const items=rows.map(m=>{
    const reasons=[
      m.pending?"Chờ xác nhận":null,
      m.dispute?"Trao đổi chưa xong":null,
      m.proposal?"Bù nợ chưa xong":null,
      m.blocked?"Còn khoản cần xử lý":null,
    ].filter(Boolean);
    const done=hasSnapshot&&reasons.length===0;
    return {...m,done,label:!hasSnapshot?"Chưa đủ số liệu":done?"Đã hoàn tất":reasons.join(" · ")};
  });
  const finished=items.filter(m=>m.done),open=items.filter(m=>!m.done);
  return {total:items.length,done:finished.length,finished,open};
}
