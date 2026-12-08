import {
  Plus,ArrowLeft,ChevronRight,CalendarDays,Ellipsis,Bell,Repeat2,Settings,
  CircleUserRound,Users,Wallet,ArrowLeftRight,CircleCheck,CircleX,CalendarCheck,
  CalendarClock,MessageSquareWarning,BellRing,ReceiptText,Ban,Download,X,
  Check,CheckCheck,Trash2,MessageSquare, type LucideIcon,
} from "lucide-react";
import {cn} from "@/lib/utils";

/** Shared semantic icon names. UI icons use Lucide only. Brand assets and QR
 * graphics are deliberately separate; never replace them with generic icons. */
const icons={
  add:Plus,back:ArrowLeft,next:ChevronRight,calendar:CalendarDays,more:Ellipsis,
  bell:Bell,repeat:Repeat2,settings:Settings,person:CircleUserRound,groups:Users,wallet:Wallet,
  transfer:ArrowLeftRight,checkCircle:CircleCheck,cross:CircleX,calendarCheck:CalendarCheck,
  calendarClock:CalendarClock,messageWarning:MessageSquareWarning,reminder:BellRing,
  receipt:ReceiptText,ban:Ban,download:Download,close:X,check:Check,
  checkAll:CheckCheck,trash:Trash2,message:MessageSquare,
} satisfies Record<string,LucideIcon>;
export type AppIconName=keyof typeof icons;
export function AppIcon({name,size=24,className}:{name:AppIconName;size?:number;className?:string}){
  const Icon=icons[name];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" focusable="false"
    className={cn("shrink-0",className)}/>;
}
