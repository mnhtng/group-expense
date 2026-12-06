import Link from "next/link";
import type {ReactNode} from "react";
import {HugeiconsIcon} from "@hugeicons/react";
import {Add01Icon,ArrowLeft01Icon,ArrowRight01Icon,Calendar03Icon,MoreHorizontalIcon,
  Notification01Icon,RepeatIcon,Settings01Icon,UserCircleIcon,UserGroupIcon,Wallet01Icon}
  from "@hugeicons/core-free-icons";
import {cn} from "@/lib/utils";

const icons={add:Add01Icon,back:ArrowLeft01Icon,next:ArrowRight01Icon,calendar:Calendar03Icon,
  more:MoreHorizontalIcon,bell:Notification01Icon,repeat:RepeatIcon,settings:Settings01Icon,
  person:UserCircleIcon,groups:UserGroupIcon,wallet:Wallet01Icon};
export function AppIcon({name,className}:{name:keyof typeof icons;className?:string}){
  return <HugeiconsIcon icon={icons[name]} size={24} strokeWidth={1.8}
    aria-hidden="true" className={cn("shrink-0",className)}/>;
}
/** Financial subviews may refresh after a background reconciliation. Native
 * navigation avoids racing a query-only client transition with router.refresh.
 * Opt in only on those views; other application links keep Next.js routing. */
export function CycleViewLink({href,children,className,active}:{href:string;children:ReactNode;className?:string;active?:boolean}){
  // eslint-disable-next-line @next/next/no-html-link-for-pages
  return <a href={href} className={className} aria-current={active?"page":undefined}>{children}</a>;
}
export function ActionLink({href,children,secondary=false,documentNavigation=false}:{href:string;children:ReactNode;secondary?:boolean;documentNavigation?:boolean}){
  const className=cn("app-action",secondary&&"app-action-secondary");
  return documentNavigation?<CycleViewLink href={href} className={className}>{children}</CycleViewLink>:<Link href={href} className={className}>{children}</Link>;
}
export function PageHeader({title,backHref,backLabel="Quay lại",context,action}:{
  title:string;backHref?:string;backLabel?:string;context?:string;action?:ReactNode;
}){
  return <header className="app-header">
    {backHref&&<Link href={backHref} className="app-back"><AppIcon name="back"/>{backLabel}</Link>}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">{context&&<p className="app-caption mb-1 truncate">{context}</p>}
        <h1 className="app-title">{title}</h1></div>
      {action&&<div className="min-w-0 max-w-full">{action}</div>}
    </div>
  </header>;
}
export function GroupedList({children,label}:{children:ReactNode;label?:string}){
  return <div className="app-list" role={label?"region":undefined} aria-label={label}>{children}</div>;
}
export function NavigationRow({href,title,value,icon,danger=false,documentNavigation=false}:{
  href:string;title:string;value?:string;icon?:keyof typeof icons;danger?:boolean;documentNavigation?:boolean;
}){
  const RowLink=documentNavigation?CycleViewLink:Link;
  return <RowLink href={href} className={cn("app-list-row",danger&&"text-destructive")}>
    {icon&&<span className="app-row-icon"><AppIcon name={icon}/></span>}
    <span className="min-w-0 flex-1 font-medium">{title}</span>
    {value&&<span className="app-caption min-w-0 max-w-[45%] text-right [overflow-wrap:anywhere]">{value}</span>}
    <AppIcon name="next" className="size-5 text-muted-foreground"/>
  </RowLink>;
}
export function SegmentedNav({label,items,documentNavigation=false}:{label:string;items:{href:string;label:string;active:boolean}[];documentNavigation?:boolean}){
  return <nav aria-label={label} className="app-segments">
    {items.map(item=>documentNavigation?<CycleViewLink key={item.href} href={item.href} active={item.active}
      className={cn("app-segment",item.active&&"app-segment-active")}>{item.label}</CycleViewLink>:<Link key={item.href} href={item.href} scroll={false}
      aria-current={item.active?"page":undefined} className={cn("app-segment",item.active&&"app-segment-active")}>
      {item.label}
    </Link>)}
  </nav>;
}
export function EmptyState({children,action}:{children:ReactNode;action?:ReactNode}){
  return <div className="app-empty"><p>{children}</p>{action}</div>;
}
