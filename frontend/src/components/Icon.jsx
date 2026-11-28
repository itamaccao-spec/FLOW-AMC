// Bộ icon dùng chung (lucide – nét mảnh, đồng bộ). Dùng: <I n="trash" />
import {
  LayoutDashboard, Palette, FilePen, ListChecks, FolderKanban, Repeat, BarChart3, Gauge, FileText, ClipboardCheck, Building2,
  FileCog, PieChart, UserRound, Users, FileSignature, Files, TrendingUp, ArrowLeftRight, FolderOpen, MessageSquareText,
  Plane, Clock, Wallet, ShieldPlus, Percent, HeartHandshake, Megaphone, Scale, Laptop, Trophy, Settings, Inbox, Send,
  CalendarRange, Library, Banknote, Truck, Receipt, KeyRound, Network, UserCog, ShieldCheck, Briefcase, Landmark,
  Trash2, Download, Upload, ScanLine, Paperclip, Printer, Mail, Bell, Lock, ScanSearch, Zap, RefreshCw, RotateCcw, Pencil,
  X, Check, XCircle, Undo2, Copy, MessageSquare, GitBranch, AlertTriangle, Cake, Hourglass, Palmtree, ChevronRight,
  ChevronDown, CornerDownRight, CornerLeftUp, ArrowRight, Ban, Medal, List, Columns3, GanttChartSquare, CalendarDays,
  ArrowUp, ArrowDown, Flag, PlayCircle, CalendarClock, Home, MapPin, PenLine, AlignLeft, CalendarCheck, ExternalLink,
  CheckCircle2, Info, Menu, Newspaper, ThumbsUp, Heart, MessageCircle, Eye, Pin, PinOff, MoreHorizontal, Image, Video, Globe, Gavel, ChevronLeft, CheckCheck, Smile, Film, PartyPopper, Star, FileSpreadsheet, Plus, Search, LogOut, Sun, Moon, Camera, ShoppingCart,
} from 'lucide-react';

const MAP = {
  logout: LogOut, sun: Sun, moon: Moon, camera: Camera, cart: ShoppingCart,
  dashboard: LayoutDashboard, palette: Palette, 'report-pen': FilePen, tasks: ListChecks, projects: FolderKanban, repeat: Repeat,
  chart: BarChart3, gauge: Gauge, file: FileText, 'clipboard-check': ClipboardCheck, building: Building2, 'file-cog': FileCog,
  pie: PieChart, user: UserRound, users: Users, contract: FileSignature, files: Files, trending: TrendingUp, swap: ArrowLeftRight,
  folder: FolderOpen, proposal: MessageSquareText, plane: Plane, clock: Clock, wallet: Wallet, insurance: ShieldPlus,
  percent: Percent, benefit: HeartHandshake, megaphone: Megaphone, scale: Scale, laptop: Laptop, trophy: Trophy, settings: Settings,
  inbox: Inbox, send: Send, calendar: CalendarRange, library: Library, money: Banknote, supplier: Truck, receipt: Receipt,
  key: KeyRound, org: Network, 'user-cog': UserCog, shield: ShieldCheck, briefcase: Briefcase, landmark: Landmark,
  trash: Trash2, download: Download, upload: Upload, scan: ScanLine, clip: Paperclip, print: Printer, mail: Mail, bell: Bell,
  lock: Lock, 'scan-search': ScanSearch, zap: Zap, refresh: RefreshCw, reset: RotateCcw, edit: Pencil, x: X, check: Check,
  fail: XCircle, undo: Undo2, copy: Copy, comment: MessageSquare, branch: GitBranch, warn: AlertTriangle, cake: Cake,
  hourglass: Hourglass, leave: Palmtree, right: ChevronRight, down: ChevronDown, sub: CornerDownRight, parent: CornerLeftUp,
  arrow: ArrowRight, ban: Ban, medal: Medal, list: List, kanban: Columns3, gantt: GanttChartSquare, 'calendar-days': CalendarDays,
  up: ArrowUp, 'arrow-down': ArrowDown, flag: Flag, play: PlayCircle, 'calendar-clock': CalendarClock, home: Home, pin: MapPin,
  pen: PenLine, text: AlignLeft, 'calendar-check': CalendarCheck, external: ExternalLink, ok: CheckCircle2, info: Info,
  party: PartyPopper, star: Star, excel: FileSpreadsheet, plus: Plus, search: Search, menu: Menu, news: Newspaper, like: ThumbsUp, heart: Heart, 'comment-round': MessageCircle, eye: Eye, pushpin: Pin, unpin: PinOff, more: MoreHorizontal, image: Image, video: Video, globe: Globe, gavel: Gavel, left: ChevronLeft, 'check-all': CheckCheck, smile: Smile, film: Film,
};

export function I({ n, size = 16, className = '', ...p }) {
  const C = MAP[n];
  if (!C) return null;
  return <C size={size} strokeWidth={1.9} className={`ico ${className}`} aria-hidden="true" {...p} />;
}
export default I;
