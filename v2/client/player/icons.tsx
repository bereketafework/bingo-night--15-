import React from 'react';

// Extra outline icons for the v2 player app (Heroicons v2 paths).
type IconProps = { className?: string };

const Outline: React.FC<IconProps & { d: string | string[] }> = ({ className, d }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
    strokeWidth={1.8}
    stroke="currentColor"
    className={className ?? 'size-5'}
    aria-hidden="true"
  >
    {(Array.isArray(d) ? d : [d]).map((path) => (
      <path key={path} strokeLinecap="round" strokeLinejoin="round" d={path} />
    ))}
  </svg>
);

export const BellIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"
  />
);

export const WalletIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M21 12a2.25 2.25 0 0 0-2.25-2.25H15a3 3 0 1 1-6 0H5.25A2.25 2.25 0 0 0 3 12m18 0v6a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 9m18 0V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v3"
  />
);

export const ClockIcon: React.FC<IconProps> = ({ className }) => (
  <Outline className={className} d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
);

export const HomeIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25"
  />
);

export const UserIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"
  />
);

export const PlusIcon: React.FC<IconProps> = ({ className }) => <Outline className={className} d="M12 4.5v15m7.5-7.5h-15" />;

/** A bingo card: a header row over a grid. */
export const CardsIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d={[
      'M5.25 3.75h13.5a1.5 1.5 0 0 1 1.5 1.5v13.5a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5V5.25a1.5 1.5 0 0 1 1.5-1.5Z',
      'M3.75 8.25h16.5M3.75 14.25h16.5M9.25 8.25v12M14.75 8.25v12',
    ]}
  />
);

export const MailIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75"
  />
);

export const ShieldCheckIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"
  />
);

export const CrownIcon: React.FC<IconProps> = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className={className ?? 'size-4'} aria-hidden="true">
    <path d="M3 7.5 7.5 11 12 4.5 16.5 11 21 7.5 19.5 18h-15L3 7.5Zm1.5 12h15V21h-15v-1.5Z" />
  </svg>
);

export const ArrowDownIcon: React.FC<IconProps> = ({ className }) => (
  <Outline className={className} d="M12 4.5v15m0 0 6.75-6.75M12 19.5l-6.75-6.75" />
);

export const ArrowUpIcon: React.FC<IconProps> = ({ className }) => (
  <Outline className={className} d="M12 19.5v-15m0 0-6.75 6.75M12 4.5l6.75 6.75" />
);

export const LockIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
  />
);

export const SignalIcon: React.FC<IconProps> = ({ className }) => (
  <Outline
    className={className}
    d="M9.348 14.652a3.75 3.75 0 0 1 0-5.304m5.304 0a3.75 3.75 0 0 1 0 5.304m-7.425 2.121a6.75 6.75 0 0 1 0-9.546m9.546 0a6.75 6.75 0 0 1 0 9.546M5.106 18.894c-3.808-3.807-3.808-9.98 0-13.788m13.788 0c3.808 3.807 3.808 9.98 0 13.788M12 12h.008v.008H12V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z"
  />
);
