import React from 'react';
import { Activity, PackageCheck, Bike, Zap, MapPin } from 'lucide-react';

export type NavItem = 'overview' | 'dispatch' | 'orders' | 'riders' | 'tracking';

export interface NavLinkProps {
  item: NavItem;
  href?: string;
  onClick?: () => void;
  children?: React.ReactNode;
}

export function NavLink({ item, href = `#${item}`, onClick, children, ...rest }: NavLinkProps) {
  const labels: Record<NavItem, React.ReactNode> = {
    overview: <Activity size={17} />,
    dispatch: <Zap size={17} />,
    orders: <PackageCheck size={17} />,
    riders: <Bike size={17} />,
    tracking: <MapPin size={17} />,
  };

  return (
    <a
      className="nav-item"
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (onClick) onClick();
      }}
    >
      {labels[item]}
      {children ? <span>{item.replace('-', ' ')}</span> : <span />}
    </a>
  );
}