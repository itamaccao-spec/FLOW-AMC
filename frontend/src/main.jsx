import React, { lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { ToastProvider } from './components/ui';
import Layout from './components/Layout';
import Login from './pages/account/Login';
import Feed from './pages/social/Feed';
import './styles.css';
import { applyTheme } from './theme';
import { installSelectSearch } from './selectSearch';

// Các trang tải khi cần (chia nhỏ gói JS, mở app nhanh hơn)
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Messenger = lazy(() => import('./pages/social/Messenger'));
const WorkPlus = lazy(() => import('./pages/work/WorkPlus'));
const MyReports = lazy(() => import('./pages/reports/MyReports'));
const ReportForm = lazy(() => import('./pages/reports/ReportForm'));
const ReportDetail = lazy(() => import('./pages/reports/ReportDetail'));
const ReportsList = lazy(() => import('./pages/reports/ReportsList'));
const Submission = lazy(() => import('./pages/reports/Submission'));
const Tasks = lazy(() => import('./pages/work/Tasks'));
const TaskDetail = lazy(() => import('./pages/work/TaskDetail'));
const DeptReports = lazy(() => import('./pages/reports/DeptReports'));
const DeptReportForm = lazy(() => import('./pages/reports/DeptReportForm'));
const DeptReportDetail = lazy(() => import('./pages/reports/DeptReportDetail'));
const AdminOrg = lazy(() => import('./pages/admin/AdminOrg'));
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers'));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings'));
const Profile = lazy(() => import('./pages/account/Profile'));
const Payables = lazy(() => import('./pages/payables/Payables'));
const PayableDetail = lazy(() => import('./pages/payables/PayableDetail'));
const Suppliers = lazy(() => import('./pages/payables/Suppliers'));
const DnttTemplates = lazy(() => import('./pages/payables/DnttTemplates'));
const Projects = lazy(() => import('./pages/work/Projects'));
const ProjectDetail = lazy(() => import('./pages/work/Projects').then((m) => ({ default: m.ProjectDetail })));
const ReportForms = lazy(() => import('./pages/reports/ReportForms'));
const ReportFormSummary = lazy(() => import('./pages/reports/ReportForms').then((m) => ({ default: m.ReportFormSummary })));
const Workload = lazy(() => import('./pages/work/Workload'));
const HrmDashboard = lazy(() => import('./pages/hrm/Hrm'));
const Employees = lazy(() => import('./pages/hrm/Hrm').then((m) => ({ default: m.Employees })));
const EmployeeDetail = lazy(() => import('./pages/hrm/Hrm').then((m) => ({ default: m.EmployeeDetail })));
const Leave = lazy(() => import('./pages/hrm/Hrm').then((m) => ({ default: m.Leave })));
const Attendance = lazy(() => import('./pages/hrm/Hrm').then((m) => ({ default: m.Attendance })));
const Roles = lazy(() => import('./pages/hrm/Hrm').then((m) => ({ default: m.Roles })));
const Contracts = lazy(() => import('./pages/hrm/Contracts'));
const ContractDetail = lazy(() => import('./pages/hrm/Contracts').then((m) => ({ default: m.ContractDetail })));
const HrModulePage = lazy(() => import('./pages/hrm/HrModules'));
const HrSettings = lazy(() => import('./pages/hrm/HrModules').then((m) => ({ default: m.HrSettings })));
const TimesheetCodes = lazy(() => import('./pages/hrm/HrExtra').then((m) => ({ default: m.TimesheetCodes })));
const HrActivity = lazy(() => import('./pages/hrm/HrExtra').then((m) => ({ default: m.HrActivity })));
const Account = lazy(() => import('./pages/account/Account'));
const Office = lazy(() => import('./pages/office/Office'));
const ContractBatch = lazy(() => import('./pages/hrm/ContractBatch'));
const AdminSecurity = lazy(() => import('./pages/admin/AdminSecurity'));
const Payroll = lazy(() => import('./pages/hrm/Payroll'));
const HrDashboard = lazy(() => import('./pages/hrm/HrDashboard'));
const Appearance = lazy(() => import('./pages/account/Appearance'));
const RecurringTasks = lazy(() => import('./pages/work/WorkExtra').then((m) => ({ default: m.RecurringTasks })));
const WorkReports = lazy(() => import('./pages/work/WorkExtra').then((m) => ({ default: m.WorkReports })));
const Assets = lazy(() => import('./pages/assets/Assets'));
const AssetDetail = lazy(() => import('./pages/assets/Assets').then((m) => ({ default: m.AssetDetail })));
const AssetLabels = lazy(() => import('./pages/assets/Assets').then((m) => ({ default: m.AssetLabels })));
const Sales = lazy(() => import('./pages/sales/Sales'));
const AiTools = lazy(() => import('./pages/payables/AiTools'));

applyTheme(null); // áp chế độ sáng/tối ngay khi mở app
installSelectSearch(); // ô chọn dài có ô tìm kiếm (không dấu)

function Guard({ children, min }) {
  const { user, loading, atLeast } = useAuth();
  if (loading) return <div className="empty">Đang tải…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (min && !atLeast(min)) return <Navigate to="/" replace />;
  return children;
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Guard><Layout /></Guard>}>
        <Route index element={<Feed />} />
        <Route path="overview" element={<Dashboard />} />
        <Route path="chat" element={<Messenger />} />
        <Route path="workplus" element={<WorkPlus />} />
        <Route path="my-reports" element={<MyReports />} />
        <Route path="reports/new" element={<ReportForm />} />
        <Route path="reports/:id" element={<ReportDetail />} />
        <Route path="reports/:id/edit" element={<ReportForm />} />
        <Route path="reports" element={<Guard min="manager"><ReportsList /></Guard>} />
        <Route path="submission" element={<Guard min="manager"><Submission /></Guard>} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="tasks/:id" element={<TaskDetail />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="workload" element={<Workload />} />
        <Route path="work/recurring" element={<RecurringTasks />} />
        <Route path="work/reports" element={<WorkReports />} />
        <Route path="account" element={<Account />} />
        <Route path="office" element={<Office />} />
        <Route path="hrm" element={<HrmDashboard />} />
        <Route path="hrm/employees" element={<Employees />} />
        <Route path="hrm/employees/:id" element={<EmployeeDetail />} />
        <Route path="hrm/contracts" element={<Contracts />} />
        <Route path="hrm/contracts/batch" element={<ContractBatch />} />
        <Route path="hrm/contracts/:id" element={<ContractDetail />} />
        <Route path="hrm/m/:group" element={<HrModulePage />} />
        <Route path="hrm/settings" element={<HrSettings />} />
        <Route path="hrm/timesheet-codes" element={<TimesheetCodes />} />
        <Route path="hrm/activity" element={<HrActivity />} />
        <Route path="hrm/leave" element={<Leave />} />
        <Route path="hrm/attendance" element={<Attendance />} />
        <Route path="hrm/payroll" element={<Payroll />} />
        <Route path="hrm/reports" element={<HrDashboard />} />
        <Route path="settings/appearance" element={<Appearance />} />
        <Route path="admin/roles" element={<Guard min="admin"><Roles /></Guard>} />
        <Route path="report-forms" element={<Guard min="manager"><ReportForms /></Guard>} />
        <Route path="report-forms/:id/summary" element={<Guard min="manager"><ReportFormSummary /></Guard>} />
        <Route path="dept-reports" element={<Guard min="manager"><DeptReports /></Guard>} />
        <Route path="dept-reports/new" element={<Guard min="manager"><DeptReportForm /></Guard>} />
        <Route path="dept-reports/:id" element={<Guard min="manager"><DeptReportDetail /></Guard>} />
        <Route path="dept-reports/:id/edit" element={<Guard min="manager"><DeptReportForm /></Guard>} />
        <Route path="admin/org" element={<Guard min="admin"><AdminOrg /></Guard>} />
        <Route path="admin/users" element={<Guard min="admin"><AdminUsers /></Guard>} />
        <Route path="admin/settings" element={<Guard min="admin"><AdminSettings /></Guard>} />
        <Route path="admin/security" element={<Guard min="admin"><AdminSecurity /></Guard>} />
        <Route path="assets" element={<Assets />} />
        <Route path="sales" element={<Sales />} />
        <Route path="assets/labels" element={<AssetLabels />} />
        <Route path="assets/:id" element={<AssetDetail />} />
        <Route path="payables" element={<Guard><Payables /></Guard>} />
        <Route path="ai-tools" element={<Guard><AiTools /></Guard>} />
        <Route path="payables/:id" element={<Guard><PayableDetail /></Guard>} />
        <Route path="suppliers" element={<Guard><Suppliers /></Guard>} />
        <Route path="dntt-templates" element={<Guard><DnttTemplates /></Guard>} />
        <Route path="profile" element={<Profile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
