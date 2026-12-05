import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api, type Branch, type Notification, type User } from "../lib/api";
import { useResource, useUnreadCount } from "../lib/hooks";
import { ROLE_LABELS, fmtTime } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { BrandMark, Icon, type IconName } from "../ui/Icon";
import { Avatar, IconButton, Modal, NotificationList, Spinner } from "../ui/kit";
import { AccountPage } from "../customer/Account";
import { Dashboard } from "./Dashboard";
import { AdminOrderPage, AdminOrders } from "./Orders";
import { NewOrder } from "./NewOrder";
import { TripPage, Trips } from "./Trips";
import { Inventory } from "./Inventory";
import { Customers, StaffPage } from "./People";
import { BranchesPage, ProductsPage } from "./Settings";
import { Feedback, Remittances, Reports } from "./Reports";
import { Dispatch } from "./Dispatch";
import { AuditLog, CashClosingPage } from "./Money";
import { Applications } from "./Applications";

interface AdminCtx {
  user: User;
  branches: Branch[];
  /** Selected branch filter; null = all branches the user can see. */
  branchId: number | null;
  setBranchId: (id: number | null) => void;
  isOwner: boolean;
  isManager: boolean;
  reloadBranches: () => void;
}
const Ctx = createContext<AdminCtx>(null as never);
export const useAdmin = () => useContext(Ctx);

const BRANCH_KEY = "aquafresh_admin_branch";

type Section = { id: string; label: string; icon: IconName; roles?: string[]; group: string };
const SECTIONS: Section[] = [
  { id: "", label: "Dashboard", icon: "home", group: "Operations" },
  { id: "orders", label: "Orders", icon: "orders", group: "Operations" },
  { id: "new-order", label: "Phone order", icon: "phone", group: "Operations" },
  { id: "pos", label: "Walk-in sale", icon: "cash", group: "Operations" },
  { id: "dispatch", label: "Dispatch", icon: "navigation", group: "Operations" },
  { id: "trips", label: "Trips", icon: "truck", group: "Operations" },
  { id: "inventory", label: "Inventory", icon: "box", group: "Operations" },
  { id: "remittances", label: "Remittances", icon: "wallet", group: "Money" },
  { id: "cash-closing", label: "Cash closing", icon: "cash", group: "Money", roles: ["owner", "branch_manager"] },
  { id: "audit", label: "Audit log", icon: "shield", group: "Money", roles: ["owner", "branch_manager"] },
  { id: "customers", label: "Customers", icon: "users", group: "People" },
  { id: "staff", label: "Staff", icon: "user", group: "People", roles: ["owner", "branch_manager"] },
  { id: "applications", label: "Job applications", icon: "orders", group: "People", roles: ["owner", "branch_manager"] },
  { id: "reports", label: "Reports", icon: "chart", group: "Insights", roles: ["owner", "branch_manager"] },
  { id: "feedback", label: "Feedback", icon: "star", group: "Insights" },
  { id: "branches", label: "Branches", icon: "store", group: "Settings", roles: ["owner", "branch_manager"] },
  { id: "products", label: "Products & prices", icon: "droplet", group: "Settings", roles: ["owner"] },
];

export function AdminApp({ user, onUser, onLogout }: { user: User; onUser: (u: User) => void; onLogout: () => void }) {
  const { segments } = useRoute();
  const page = segments[0] ?? "";
  const isOwner = user.role === "owner";
  const isManager = isOwner || user.role === "branch_manager";
  const branches = useResource(() => api.adminBranches().then((r) => r.branches), []);
  const [branchId, setBranchIdState] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem(`${BRANCH_KEY}_${user.id}`);
      return v ? Number(v) : null;
    } catch {
      return null;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const { unread, refresh } = useUnreadCount();
  const counts = useResource(() => api.dashboard(branchId).then((d) => d.kpi), [branchId], 30000);

  // Non-owners with one branch are locked to it.
  useEffect(() => {
    const list = branches.data;
    if (!list) return;
    if (branchId !== null && !list.some((b) => b.id === branchId)) setBranchIdState(null);
    if (!isOwner && list.length === 1 && branchId !== list[0].id) setBranchIdState(list[0].id);
  }, [branches.data, branchId, isOwner]);

  useEffect(() => setDrawer(false), [page]);

  const setBranchId = (id: number | null) => {
    setBranchIdState(id);
    try {
      if (id === null) localStorage.removeItem(`${BRANCH_KEY}_${user.id}`);
      else localStorage.setItem(`${BRANCH_KEY}_${user.id}`, String(id));
    } catch {
      /* ignore */
    }
  };

  const visible = SECTIONS.filter((s) => !s.roles || s.roles.includes(user.role));
  const ctx = useMemo<AdminCtx>(
    () => ({ user, branches: branches.data ?? [], branchId, setBranchId, isOwner, isManager, reloadBranches: () => void branches.reload(true) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, branches.data, branchId, isOwner, isManager],
  );

  if (!branches.data) {
    return <div className="boot-screen"><BrandMark /><Spinner /></div>;
  }

  const allowed = visible.some((s) => s.id === page) || ["account", "notifications"].includes(page);
  let content;
  if (!allowed) content = <Dashboard />;
  else if (page === "orders" && segments[1]) content = <AdminOrderPage id={Number(segments[1])} />;
  else if (page === "orders") content = <AdminOrders />;
  else if (page === "new-order") content = <NewOrder mode="phone" />;
  else if (page === "pos") content = <NewOrder mode="walk_in" />;
  else if (page === "trips" && segments[1]) content = <TripPage id={Number(segments[1])} />;
  else if (page === "trips") content = <Trips />;
  else if (page === "remittances") content = <Remittances />;
  else if (page === "dispatch") content = <Dispatch />;
  else if (page === "cash-closing") content = <CashClosingPage />;
  else if (page === "audit") content = <AuditLog />;
  else if (page === "applications") content = <Applications />;
  else if (page === "inventory") content = <Inventory />;
  else if (page === "customers") content = <Customers />;
  else if (page === "staff") content = <StaffPage />;
  else if (page === "reports") content = <Reports />;
  else if (page === "feedback") content = <Feedback />;
  else if (page === "branches") content = <BranchesPage />;
  else if (page === "products") content = <ProductsPage />;
  else if (page === "account") content = <AccountPage user={user} onUser={onUser} onLogout={onLogout} />;
  else content = <Dashboard />;

  const selectedBranch = branches.data.find((b) => b.id === branchId);
  const badgeFor = (id: string) => {
    const k = counts.data;
    if (!k) return 0;
    if (id === "orders") return k.pending + k.to_verify;
    if (id === "remittances") return k.unremitted_trips + k.remittances_to_verify;
    if (id === "dispatch") return k.dispatch_ready;
    if (id === "applications") return k.applications_pending;
    return 0;
  };
  const groups = [...new Set(visible.map((s) => s.group))];

  return (
    <Ctx.Provider value={ctx}>
      <div className={`admin-shell ${drawer ? "drawer-open" : ""}`}>
        <aside className="admin-sidebar" aria-label="Main menu">
          <div className="sidebar-top">
            <BrandMark light />
            <button type="button" className="icon-btn sidebar-close" aria-label="Close menu" onClick={() => setDrawer(false)}>
              <Icon name="x" />
            </button>
          </div>
          <nav>
            {groups.map((g) => (
              <div key={g} className="nav-group">
                <span className="nav-label">{g}</span>
                {visible.filter((s) => s.group === g).map((s) => (
                  <a key={s.id} href={`#/${s.id}`} className={page === s.id ? "active" : ""}>
                    <Icon name={s.icon} size={19} />
                    <span>{s.label}</span>
                    {!!badgeFor(s.id) && <b>{badgeFor(s.id)}</b>}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-branch">
            <span>{branchId === null ? (isOwner ? "OWNER VIEW" : "YOUR BRANCHES") : "BRANCH"}</span>
            <strong>{selectedBranch?.name ?? "All branches"}</strong>
            {selectedBranch && <small>Open {fmtTime(selectedBranch.open_time)} – {fmtTime(selectedBranch.close_time)}</small>}
          </div>
          <a className="sidebar-user" href="#/account">
            <Avatar name={user.full_name} size={36} />
            <span>
              <strong>{user.full_name}</strong>
              <small>{ROLE_LABELS[user.role]} · {user.role === "owner" ? "All branches" : user.assignments.map((a) => a.branch_name.replace("AquaFresh - ", "")).filter((v, i, l) => l.indexOf(v) === i).join(", ")}</small>
            </span>
            <Icon name="settings" size={17} />
          </a>
        </aside>
        <div className="drawer-scrim" onClick={() => setDrawer(false)} />

        <div className="admin-main">
          <header className="admin-topbar">
            <IconButton icon="menu" label="Open menu" className="menu-btn" onClick={() => setDrawer(true)} />
            <div className="topbar-brand"><BrandMark /></div>
            {branches.data.length > 1 && (
              <label className="branch-select">
                <Icon name="store" size={16} />
                <select value={branchId ?? ""} onChange={(e) => setBranchId(e.target.value ? Number(e.target.value) : null)} aria-label="Branch">
                  <option value="">All branches</option>
                  {branches.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                <Icon name="chevronDown" size={14} />
              </label>
            )}
            <div className="topbar-actions">
              <IconButton icon="bell" label="Notifications" badge={unread} onClick={() => setNotifOpen(true)} />
              <button type="button" className="topbar-logout" onClick={onLogout}><Icon name="logout" size={18} /><span>Log out</span></button>
            </div>
          </header>
          <main className="admin-content">{content}</main>
        </div>
      </div>
      <NotificationsModal open={notifOpen} onClose={() => setNotifOpen(false)} onChange={refresh} />
    </Ctx.Provider>
  );
}

function NotificationsModal({ open, onClose, onChange }: { open: boolean; onClose: () => void; onChange: () => void }) {
  const [items, setItems] = useState<Notification[] | null>(null);
  useEffect(() => {
    if (!open) return;
    setItems(null);
    api.notifications().then((r) => setItems(r.notifications)).catch(() => setItems([]));
  }, [open]);
  const openItem = async (n: Notification) => {
    if (!n.is_read) await api.readNotifications(n.id).catch(() => undefined);
    onChange();
    onClose();
    if (n.order_id) navigate(`/orders/${n.order_id}`);
    else if (n.trip_id) navigate(`/trips/${n.trip_id}`);
  };
  return (
    <Modal open={open} onClose={onClose} title="Notifications" kicker="ALERTS" size="md">
      {items === null ? <Spinner /> : (
        <NotificationList
          items={items}
          onOpen={openItem}
          onReadAll={async () => {
            await api.readNotifications().catch(() => undefined);
            setItems((l) => l?.map((n) => ({ ...n, is_read: true })) ?? null);
            onChange();
          }}
        />
      )}
    </Modal>
  );
}

/** Branch the current screen should act on (selected one, or the user's only branch). */
export function useActiveBranch(): Branch | null {
  const { branches, branchId } = useAdmin();
  if (branchId !== null) return branches.find((b) => b.id === branchId) ?? null;
  return branches.length === 1 ? branches[0] : null;
}
