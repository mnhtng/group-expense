/** Event-specific presentation, not a live financial status. Never infer a
 * payment from arbitrary prose or turn a historical event into a new action. */
type Tone="attention"|"success"|"danger"|"neutral";
type Symbol="transfer"|"check"|"cross"|"calendar"|"repeat"|"message"|"bell"|"receipt";
type Spec={title:string;status:string;symbol:Symbol;tone:Tone;detail?:string};
type Notice={kind:string;title:string;body:string;amountMinor?:string|null;direction?:"pay"|"receive"|null};
const spec=(title:string,status:string,symbol:Symbol,tone:Tone,detail?:string):Spec=>({title,status,symbol,tone,detail});

export function describeNotification(n:Notice):Spec & {amount:string|null;directionLabel:string|null}{
  let s:Spec;
  switch(n.kind){
    case "settlement_requested":s=spec("Yêu cầu thanh toán","Cần xác nhận","transfer","attention");break;
    case "settlement_confirmed":s=spec("Thanh toán hoàn tất","Hai bên đã xác nhận","check","success");break;
    case "settlement_rejected":s=spec("Thanh toán bị từ chối","Đã từ chối","cross","danger");break;
    case "settlement_cancelled":s=spec("Yêu cầu đã hủy","Đã hủy","cross","neutral");break;
    case "cycle_review":s=spec("Kỳ chờ kiểm tra","Chờ kiểm tra","calendar","attention");break;
    case "cycle_locked":s=spec("Kỳ đã chốt số liệu","Đã chốt số liệu","calendar","neutral");break;
    case "setoff_proposed":
      s=n.title==="Xác nhận tiền đã chuyển/nhận"
        ?spec("Xác nhận tiền bù nợ","Cần xác nhận","repeat","attention")
        :spec("Đề xuất bù nợ","Chờ xác nhận","repeat","attention");break;
    case "setoff_decision":
      // Distinguish historical decisions using the exact legacy producer copy.
      if(n.body==="Một bên đã đồng ý; còn cần đủ hai người.")s=spec("Cập nhật bù nợ","Một bên đã đồng ý","repeat","neutral");
      else if(n.body==="Đề xuất đã bị từ chối.")s=spec("Bù nợ bị từ chối","Đã từ chối","cross","danger");
      else if(n.body==="Một bên đã rút lại đồng thuận.")s=spec("Cập nhật bù nợ","Đã rút đồng thuận","repeat","neutral");
      else if(n.body==="Đề xuất không còn hợp lệ; cần xem lại nguồn công nợ.")s=spec("Bù nợ không còn hợp lệ","Cần kiểm tra","repeat","attention");
      else s=spec(n.title,"Cập nhật","repeat","neutral",n.body);break;
    case "setoff_applied":
      s=n.title==="Đã tự động bù trừ 0đ"
        ?spec("Tự động bù nợ","0đ chuyển tiền","repeat","success")
        :spec("Đã bù nợ","Không chuyển tiền","check","success");break;
    case "late_invoice_attributed":s=spec("Khoản nhập muộn","Đã thêm vào kỳ","receipt","neutral");break;
    case "cycle_dispute_opened":s=spec("Trao đổi về khoản nợ","Cần xem xét","message","attention");break;
    case "cycle_dispute_responded":s=spec("Phản hồi về khoản nợ","Có phản hồi mới","message","neutral");break;
    case "cycle_dispute_closed":s=spec("Trao đổi đã kết thúc","Đã kết thúc","check","success");break;
    case "cycle_reminder":s=spec(n.title,"Nhắc nhở","bell","attention",n.body);break;
    default:s=spec(n.title,"","bell","neutral",n.body);
  }
  const payment=["settlement_requested","settlement_confirmed","settlement_rejected","settlement_cancelled"].includes(n.kind);
  const amount=payment&&typeof n.amountMinor==="string"&&/^\d+$/.test(n.amountMinor)
    ?new Intl.NumberFormat("vi-VN").format(BigInt(n.amountMinor))+" đ":null;
  const directionLabel=amount?(n.direction==="pay"?"Khoản bạn trả":n.direction==="receive"?"Khoản bạn nhận":null):null;
  // A legacy API response may not include structured financial data.
  // Keep its original text rather than silently hiding the amount.
  return {...s,detail:payment&&!amount?n.body:s.detail,amount,directionLabel};
}
