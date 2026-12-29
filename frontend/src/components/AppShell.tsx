import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useFrappeAuth } from 'frappe-react-sdk';
import { Icon, type IconName } from './Icon';
import { useTheme } from '../lib/theme';

const NAV: { to: string; label: string; icon: IconName }[] = [
	{ to: '/material-requests', label: 'Material requests', icon: 'file-text' },
	{ to: '/purchase-orders', label: 'Purchase orders', icon: 'cube' },
	{ to: '/receipts', label: 'Receipts', icon: 'package' },
	{ to: '/approvals', label: 'Approvals', icon: 'shield-check' },
	{ to: '/payments', label: 'Payments', icon: 'banknote' },
];

const BRAND = import.meta.env.BASE_URL + 'brand/';
const COMPANY_LOGO = '/assets/procureflow/img/sanskruti-group-asia-logo.png';
const COLLAPSE_KEY = 'procureflow:nav-collapsed';

function initialsOf(user: string | null | undefined): string {
	if (!user) return '·';
	const local = user.split('@')[0];
	const parts = local.split(/[._\-\s]+/).filter(Boolean);
	const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : local.slice(0, 2);
	return letters.toUpperCase();
}

function getInitialCollapsed(): boolean {
	try {
		return localStorage.getItem(COLLAPSE_KEY) === '1';
	} catch {
		return false;
	}
}

const linkClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'on' : '');

// Dashboard/Reports have no source in this app (see memory:
// dux-sanskruti-procureflow-app) — they're served by a preserved legacy
// bundle, a genuinely SEPARATE app from this one. A <NavLink> would try to
// client-side route to them within THIS router (landing on the 404
// Placeholder, since this SPA has no such route) instead of handing off to
// the other bundle — so these are plain <a> tags, forcing a real page load
// that lets the server serve the legacy bundle for these two paths.
const DASHBOARD_HREF = '/procureflow/dashboard';
const REPORTS_HREF = '/procureflow/reports';

export function AppShell() {
	const { theme, toggle } = useTheme();
	const { currentUser } = useFrappeAuth();
	const [collapsed, setCollapsed] = useState(getInitialCollapsed);

	useEffect(() => {
		try {
			localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
		} catch {
			/* not persistable — toggle still works this session */
		}
	}, [collapsed]);

	return (
		<div className="layout">
			<aside className={collapsed ? 'sidebar collapsed' : 'sidebar'}>
				<div className="brand">
					<img className="cologo" src={COMPANY_LOGO} alt="Sanskruti" style={{ maxHeight: collapsed ? 30 : 52, width: 'auto' }} />
					<div className="btext">
						<div className="nm">
							Procure<em>Flow</em>
						</div>
					</div>
				</div>

				<nav className="snav">
						<a href={DASHBOARD_HREF} title={collapsed ? 'Dashboard' : undefined}>
							<Icon name="layers" size={16} />
							<span className="lbl">Dashboard</span>
						</a>
					{NAV.map((item) => (
						<NavLink key={item.to} to={item.to} className={linkClass} title={collapsed ? item.label : undefined}>
							<Icon name={item.icon} size={16} />
							<span className="lbl">{item.label}</span>
						</NavLink>
					))}
						<a href={REPORTS_HREF} title={collapsed ? 'Reports' : undefined}>
							<Icon name="file-text-alt" size={16} />
							<span className="lbl">Reports</span>
						</a>
					<div className="push" />
					<NavLink to="/settings" className={linkClass} title={collapsed ? 'Settings' : undefined}>
						<Icon name="sliders" size={16} />
						<span className="lbl">Settings</span>
					</NavLink>
				</nav>

				<a className="duxcredit" href="https://duxdigitech.com" target="_blank" rel="noreferrer" title="Built by DUX Digitech">
					<span className="dxby">Built by</span>
					<img className="dx-l" src={BRAND + 'dux-logo.png'} alt="DUX Digitech" />
					<img className="dx-w" src={BRAND + 'dux-logo-white.png'} alt="DUX Digitech" />
				</a>

				<div className="sfoot">
					<button
						className="icbtn collapse-btn"
						onClick={() => setCollapsed((c) => !c)}
						title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
						aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
					>
						<Icon name="chevron" size={16} />
					</button>
					<button className="icbtn" onClick={toggle} title="Toggle theme" aria-label="Toggle theme">
						<Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
					</button>
					<div className="usr" title={currentUser ?? ''}>
						{initialsOf(currentUser)}
					</div>
				</div>
			</aside>

			<div className="content">
				<Outlet />
			</div>
		</div>
	);
}
