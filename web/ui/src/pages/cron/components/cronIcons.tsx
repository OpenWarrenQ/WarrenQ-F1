// 定时任务图标：SVG path 逐字拷贝源文件（ui/src/ui/icons/shared.ts、
// ui/src/ui/icons/cron-manage.ts、cron-page.ts 内联 messageLine/describeLine），
// 去 lit 原样。
import type { JSX } from "react";

export function CronSearchIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M7.66667 13.0326C10.7963 13.0326 13.3333 10.4955 13.3333 7.36589C13.3333 4.23629 10.7963 1.69922 7.66667 1.69922C4.53707 1.69922 2 4.23629 2 7.36589C2 10.4955 4.53707 13.0326 7.66667 13.0326Z" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.5742 11.4375L14.4027 14.2659" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CronRefreshIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M13.5 8C13.5 11.0376 11.0376 13.5 8 13.5C6.89321 13.5 5.86278 13.1731 5 12.6105" stroke="#0080FF" strokeWidth="1.2" strokeMiterlimit="10" strokeLinecap="round" />
      <path d="M2.5 8C2.5 4.96243 4.96243 2.5 8 2.5C9.10679 2.5 10.1372 2.82692 11 3.38947" stroke="#0080FF" strokeWidth="1.2" strokeMiterlimit="10" strokeLinecap="round" />
      <path d="M3.80646 8H1.19354C0.91404 8 0.758649 8.32331 0.933252 8.54157L2.23971 10.1746C2.37315 10.3414 2.62685 10.3414 2.76029 10.1746L4.06675 8.54157C4.24135 8.32331 4.08596 8 3.80646 8Z" fill="#0080FF" />
      <path d="M12.1935 8H14.8065C15.086 8 15.2414 7.67669 15.0667 7.45843L13.7603 5.82536C13.6268 5.65856 13.3732 5.65856 13.2397 5.82536L11.9333 7.45843C11.7586 7.67669 11.914 8 12.1935 8Z" fill="#0080FF" />
    </svg>
  );
}

export function CronClockIcon(): JSX.Element {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M2.99915 4.50008C2.99915 2.84322 4.34229 1.50008 5.99915 1.50008H15.8778C16.2757 1.50008 16.6572 1.65811 16.9385 1.93942L20.5598 5.56074C20.8411 5.84204 20.9991 6.22357 20.9991 6.6214V19.5001C20.9991 21.1569 19.656 22.5001 17.9991 22.5001H5.99915C4.34229 22.5001 2.99915 21.1569 2.99915 19.5001V4.50008Z" fill="#0080FF" />
      <path d="M12 8.5C14.7614 8.5 17 10.7386 17 13.5C17 16.2614 14.7614 18.5 12 18.5C9.23858 18.5 7 10.7386 7 13.5C7 10.7386 9.23858 8.5 12 8.5ZM11.583 10.166C11.123 10.1662 10.7501 10.54 10.75 11V13.7773C10.75 13.9212 10.7864 14.0567 10.8506 14.1748C10.8762 14.222 10.9065 14.2665 10.9404 14.3076C10.9913 14.3692 11.0508 14.4239 11.1172 14.4688C11.1614 14.4986 11.2091 14.5239 11.2588 14.5449C11.3584 14.5871 11.468 14.6103 11.583 14.6104H13.667C14.127 14.6102 14.4999 14.2374 14.5 13.7773C14.4999 13.3173 14.127 12.9445 13.667 12.9443H12.417V11C12.4169 10.5399 12.0432 10.166 11.583 10.166Z" fill="url(#cron-clock-grad)" />
      <defs>
        <linearGradient id="cron-clock-grad" x1="12.7088" y1="9.1369" x2="7.26499" y2="17.1838" gradientUnits="userSpaceOnUse">
          <stop offset="0.2" stopColor="white" />
          <stop offset="1" stopColor="#E5F3FF" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function CronAiReportIcon(): JSX.Element {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2.99915 4.5C2.99915 2.84315 4.34229 1.5 5.99915 1.5H15.8778C16.2757 1.5 16.6572 1.65804 16.9385 1.93934L20.5598 5.56066C20.8411 5.84196 20.9991 6.2235 20.9991 6.62132V19.5C20.9991 21.1569 19.656 22.5 17.9991 22.5H5.99915C4.34229 22.5 2.99915 21.1569 2.99915 19.5V4.5Z" fill="#0080FF" />
      <path d="M12 8.5C14.7614 8.5 17 10.7386 17 13.5C17 16.2614 14.7614 18.5 12 18.5C9.23858 18.5 7 10.7386 7 13.5C7 10.7386 9.23858 8.5 12 8.5ZM11.583 10.166C11.123 10.1662 10.7501 10.539 10.75 10.999V13.7773C10.75 14.2375 11.1229 14.6112 11.583 14.6113H13.667C14.1271 14.6112 14.5 14.2375 14.5 13.7773C14.4998 13.3174 14.127 12.9445 13.667 12.9443H12.417V10.999C12.4169 10.5389 12.0432 10.166 11.583 10.166Z" fill="url(#cron-ai-report-grad)" />
      <defs>
        <linearGradient id="cron-ai-report-grad" x1="12.7088" y1="9.1369" x2="7.26499" y2="17.1838" gradientUnits="userSpaceOnUse">
          <stop offset="0.2" stopColor="white" />
          <stop offset="1" stopColor="#E5F3FF" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function CronFaultEditIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <g clipPath="url(#cron-clip-edit)">
        <path d="M8.40039 2.39844H3.40039C2.84811 2.39844 2.40039 2.84615 2.40039 3.39844V12.5984C2.40039 13.1507 2.8481 13.5984 3.40039 13.5984H12.6004C13.1527 13.5984 13.6004 13.1507 13.6004 12.5984V7.59844" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M6.40039 9.75391L13.7543 2.4" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <defs>
        <clipPath id="cron-clip-edit">
          <rect width="16" height="16" fill="white" />
        </clipPath>
      </defs>
    </svg>
  );
}

export function CronFaultStopIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M4.5 3.5V12.5" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.5 3.5V12.5" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CronFaultRunIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M4.5 3.04464L4.5 12.9554C4.5 13.7875 5.45708 14.2556 6.11394 13.7447L12.4851 8.78935C12.9999 8.38899 12.9999 7.61101 12.4851 7.21065L6.11394 2.25529C5.45708 1.7444 4.5 2.21249 4.5 3.04464Z" stroke="#1E1F1F" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function CronFaultDeleteIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3.99997L14 3.99997" />
      <path d="M3.5 3.99997V13C3.5 13.5523 3.94772 14 4.5 14H11.5C12.0523 14 12.5 13.5523 12.5 13V3.99997" />
      <path d="M6.5 6.99997V11" />
      <path d="M9.5 6.99997V11" />
      <path d="M5.5 3.99997V2.49997C5.5 2.22383 5.72386 1.99997 6 1.99997H10C10.2761 1.99997 10.5 2.22383 10.5 2.49997V3.99997" />
    </svg>
  );
}

export function CronFaultCloseIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <ellipse cx="7.9996" cy="8.00156" rx="6.39999" ry="6.4" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M5.52545 5.52539L10.4752 10.4751" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M5.52545 10.4746L10.4752 5.52486" stroke="#F53F3F" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function CronCloseIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function CronAlarmIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="13" r="8" />
      <path d="M5 3 2 6" />
      <path d="M22 6 19 3" />
      <path d="M6.38 18.7 4 21" />
      <path d="M17.64 18.67 20 21" />
      <path d="M12 9v4l2 2" />
    </svg>
  );
}

export function CronTestRunIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M9.10011 1.02047L8.96611 1.07247C8.90211 1.10247 8.87111 1.13247 8.77611 1.22247L2.55211 8.43047C2.44711 8.58047 2.44711 8.58047 2.40511 8.75547C2.39711 8.93547 2.39711 8.93547 2.45511 9.10647L2.52411 9.22047C2.54117 9.24618 2.56132 9.26969 2.58411 9.29047L2.68711 9.37547L2.76611 9.41547C2.80699 9.43783 2.85123 9.45337 2.89711 9.46147L3.02611 9.47747H6.02411L6.02511 14.1205C6.04011 14.2985 6.04011 14.2985 6.13111 14.4725L6.22711 14.5835C6.27711 14.6355 6.31711 14.6545 6.43111 14.7135C6.62911 14.7645 6.62911 14.7645 6.82211 14.7335L6.95711 14.6795C6.98707 14.6653 7.01499 14.6471 7.04011 14.6255L7.14511 14.5275L13.3651 7.32447C13.4721 7.17147 13.4721 7.17147 13.5131 7.00047C13.5207 6.93089 13.519 6.86061 13.5081 6.79147L13.4641 6.65147L13.3921 6.53247C13.375 6.5068 13.3549 6.4833 13.3321 6.46247L13.2311 6.37947L13.1491 6.33747C13.0591 6.29447 13.0291 6.29147 12.8861 6.27747H9.89011L9.89111 1.63347C9.87311 1.44647 9.87311 1.44647 9.78011 1.27547L9.68511 1.16747C9.66185 1.14414 9.63563 1.12397 9.60711 1.10747L9.48011 1.04047C9.29211 0.990474 9.29211 0.990474 9.10011 1.02047ZM8.69011 3.15647L8.69111 7.47647H11.6461L7.22311 12.5985L7.22411 8.27747H4.26811L8.69011 3.15647Z" fill="#1E1F1F" />
    </svg>
  );
}

export function CronFileIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M4 1.59961H10.5859C10.6918 1.59965 10.7932 1.64208 10.8682 1.7168L13.2832 4.13184C13.3579 4.20678 13.4004 4.30823 13.4004 4.41406V13C13.4004 13.7732 12.7732 14.4004 12 14.4004H4C3.2268 14.4004 2.59961 13.7732 2.59961 13V3C2.59961 2.2268 3.2268 1.59961 4 1.59961Z" stroke="#1E1F1F" strokeWidth="1.2" />
      <path d="M5 7.5H11" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 10.5H9" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CronCommentIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M7.64612 13.6464L6.81279 12.8131C6.71902 12.7193 6.59184 12.6667 6.45923 12.6667H2.5C1.94772 12.6667 1.5 12.219 1.5 11.6667V3C1.5 2.44772 1.94772 2 2.5 2H13.5C14.0523 2 14.5 2.44772 14.5 3V11.6667C14.5 12.219 14.0523 12.6667 13.5 12.6667H9.54012C9.40751 12.6667 9.28033 12.7193 9.18656 12.8131L8.35323 13.6464C8.15797 13.8417 7.84138 13.8417 7.64612 13.6464Z" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.33301 8.66797L10.6663 8.66797" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.33301 5.33203L10.6663 5.33203" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CronCircleIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8" fill="none">
      <circle cx="4" cy="4" r="3.25" fill="white" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function CronPlusIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 16 16" fill="none">
      <path d="M8 2V14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M2 8H14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function CronMessageLineIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M2 8C2 4.686 4.245 2 7.716 2C11.186 2 14 4.686 14 8V8.201C14 11.403 11.28 14 7.926 14H2.4C2.29391 14 2.19217 13.9579 2.11716 13.8828C2.04214 13.8078 2 13.7061 2 13.6V8ZM7.716 3.149C4.91 3.149 3.203 5.32 3.203 8V12.851H7.926C10.616 12.851 12.796 10.769 12.796 8.201V8C12.796 5.32 10.522 3.149 7.716 3.149ZM10.324 6.149C10.545 6.149 10.724 6.328 10.724 6.549V6.898C10.724 6.95053 10.7137 7.00254 10.6936 7.05107C10.6735 7.0996 10.644 7.1437 10.6068 7.18084C10.5697 7.21799 10.5256 7.24745 10.4771 7.26755C10.4285 7.28765 10.3765 7.298 10.324 7.298H5.107C5.00091 7.298 4.89917 7.25586 4.82416 7.18084C4.74914 7.10583 4.707 7.00409 4.707 6.898V6.548C4.707 6.328 4.887 6.148 5.107 6.148H10.324V6.149ZM7.716 9.77C7.716 9.87609 7.67386 9.97783 7.59884 10.0528C7.52383 10.1279 7.42209 10.17 7.316 10.17H5.107C5.00091 10.17 4.89917 10.1279 4.82416 10.0528C4.74914 9.97783 4.707 9.87609 4.707 9.77V9.421C4.707 9.201 4.887 9.021 5.107 9.021H7.316C7.536 9.021 7.716 9.201 7.716 9.421V9.77Z" fill="#1E1F1F" />
    </svg>
  );
}

export function CronDescribeLineIcon(): JSX.Element {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M13.5 8.41797V5.16421C13.5 4.899 13.3946 4.64464 13.2071 4.45711L11.0429 2.29289C10.8554 2.10536 10.601 2 10.3358 2H4C3.17157 2 2.5 2.67157 2.5 3.5V12.3333C2.5 13.1618 3.17157 13.8333 4 13.8333H6" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M5 7.5H11" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 5H9" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11 10V14" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M9 12H13" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
