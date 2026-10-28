/**
 * Generates client/src/lib/lucide-react.tsx — Phosphor icons under lucide-react import names.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as Phosphor from "@phosphor-icons/react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

/** Lucide export name -> Phosphor component name */
const map = {
  Activity: "Pulse",
  AlertCircle: "WarningCircle",
  AlertTriangle: "Warning",
  ArrowDown: "ArrowDown",
  ArrowDownRight: "ArrowDownRight",
  ArrowDownUp: "ArrowsDownUp",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  ArrowRightLeft: "ArrowsLeftRight",
  ArrowUp: "ArrowUp",
  ArrowUpCircle: "ArrowCircleUp",
  ArrowUpDown: "ArrowsDownUp",
  ArrowUpRight: "ArrowUpRight",
  AudioLines: "Waveform",
  BadgeDollarSign: "CurrencyCircleDollar",
  Ban: "Prohibit",
  Banknote: "Bank",
  BarChart: "ChartBar",
  BarChart3: "ChartBarHorizontal",
  Bell: "Bell",
  BookOpen: "BookOpen",
  Bot: "Robot",
  Brain: "Brain",
  Building2: "Buildings",
  Calendar: "Calendar",
  CalendarCheck: "CalendarCheck",
  CalendarDays: "CalendarDots",
  CalendarIcon: "Calendar",
  Check: "Check",
  CheckCircle: "CheckCircle",
  CheckCircle2: "SealCheck",
  CheckSquare: "CheckSquare",
  ChevronDown: "CaretDown",
  ChevronLeft: "CaretLeft",
  ChevronRight: "CaretRight",
  ChevronUp: "CaretUp",
  ChevronsLeft: "CaretDoubleLeft",
  ChevronsRight: "CaretDoubleRight",
  ChevronsUpDown: "CaretUpDown",
  Circle: "Circle",
  ClipboardCheck: "Clipboard",
  ClipboardList: "ClipboardText",
  Clock: "Clock",
  Code: "Code",
  Code2: "CodeBlock",
  Coins: "Coins",
  Contact2: "IdentificationCard",
  ContactRound: "IdentificationBadge",
  Cookie: "Cookie",
  Copy: "Copy",
  Cpu: "Cpu",
  CreditCard: "CreditCard",
  Crosshair: "Crosshair",
  Crown: "Crown",
  Database: "Database",
  DollarSign: "CurrencyDollar",
  Dot: "Dot",
  Download: "Download",
  Edit: "PencilSimple",
  Edit2: "PencilSimple",
  ExternalLink: "ArrowSquareOut",
  Eye: "Eye",
  EyeOff: "EyeSlash",
  FileArchive: "FileArchive",
  FileCheck: "SealCheck",
  FilePlus: "FilePlus",
  FileStack: "Files",
  FileText: "FileText",
  FileType: "FileDoc",
  Filter: "Funnel",
  Flame: "Fire",
  Gift: "Gift",
  GitBranch: "GitBranch",
  Github: "GithubLogo",
  Globe: "Globe",
  GripVertical: "DotsSixVertical",
  HardDrive: "HardDrive",
  Headphones: "Headphones",
  Heart: "Heart",
  HelpCircle: "Question",
  History: "ClockCounterClockwise",
  Home: "House",
  Image: "Image",
  Info: "Info",
  Key: "Key",
  KeyRound: "Keyhole",
  Languages: "Translate",
  Layers: "Stack",
  Layout: "Layout",
  LayoutGrid: "GridFour",
  LayoutTemplate: "Blueprint",
  LineChart: "ChartLineUp",
  Link: "LinkSimple",
  LinkIcon: "LinkSimple",
  List: "List",
  ListOrdered: "ListNumbers",
  Lock: "Lock",
  LockOpen: "LockOpen",
  LogOut: "SignOut",
  Mail: "EnvelopeSimple",
  MapPin: "MapPin",
  Megaphone: "Megaphone",
  MemoryStick: "Memory",
  Menu: "List",
  MessageCircle: "ChatCircle",
  MessageSquare: "ChatText",
  MessageSquareWarning: "SealWarning",
  Mic: "Microphone",
  Mic2: "Microphone",
  MicOff: "MicrophoneSlash",
  Minus: "Minus",
  Monitor: "Desktop",
  Moon: "Moon",
  MoreHorizontal: "DotsThree",
  MoreVertical: "DotsThreeVertical",
  Package: "Package",
  Palette: "Palette",
  PanelLeftIcon: "SidebarSimple",
  Pause: "Pause",
  PauseCircle: "PauseCircle",
  Pencil: "Pencil",
  Phone: "Phone",
  PhoneCall: "PhoneCall",
  PhoneForwarded: "PhoneTransfer",
  PhoneIncoming: "PhoneIncoming",
  PhoneMissed: "PhoneDisconnect",
  PhoneOff: "PhoneSlash",
  PhoneOutgoing: "PhoneOutgoing",
  PieChartIcon: "ChartPie",
  Play: "Play",
  PlayCircle: "PlayCircle",
  Plus: "Plus",
  Power: "Power",
  PowerOff: "Prohibit",
  Puzzle: "PuzzlePiece",
  Quote: "Quotes",
  Radio: "Radio",
  Receipt: "Receipt",
  RefreshCw: "ArrowsClockwise",
  Rocket: "Rocket",
  RotateCcw: "ArrowCounterClockwise",
  Save: "FloppyDisk",
  Search: "MagnifyingGlass",
  Send: "PaperPlaneTilt",
  Server: "HardDrives",
  Settings: "Gear",
  Settings2: "SlidersHorizontal",
  Share2: "ShareNetwork",
  Shield: "Shield",
  ShieldAlert: "ShieldWarning",
  ShieldCheck: "ShieldCheck",
  ShieldOff: "ShieldSlash",
  ShieldX: "ShieldSlash",
  ShoppingBag: "ShoppingBag",
  ShoppingCart: "ShoppingCart",
  Sliders: "Sliders",
  Smartphone: "DeviceMobile",
  Snowflake: "Snowflake",
  Sparkles: "Sparkle",
  Square: "Square",
  Star: "Star",
  StopCircle: "StopCircle",
  Sun: "Sun",
  Tag: "Tag",
  Target: "Target",
  TestTube: "TestTube",
  ThermometerSun: "Thermometer",
  Timer: "Timer",
  ToggleLeft: "ToggleLeft",
  ToggleRight: "ToggleRight",
  Trash2: "Trash",
  TrendingDown: "TrendDown",
  TrendingUp: "TrendUp",
  Twitter: "TwitterLogo",
  Type: "TextT",
  Upload: "Upload",
  User: "User",
  UserCheck: "UserCheck",
  UserPlus: "UserPlus",
  UserX: "UserMinus",
  Users: "Users",
  UsersRound: "UsersThree",
  Variable: "BracketsCurly",
  Volume2: "SpeakerHigh",
  Wallet: "Wallet",
  Wand2: "MagicWand",
  Webhook: "PlugsConnected",
  WebhookIcon: "PlugsConnected",
  Workflow: "FlowArrow",
  Wrench: "Wrench",
  X: "X",
  XCircle: "XCircle",
  XIcon: "X",
  Zap: "Lightning",
  PartyPopper: "Confetti",
  Sprout: "Plant",
  Linkedin: "LinkedinLogo",
  // Present in the committed bridge but missing from this map (added by hand before)
  CalendarClock: "CalendarBlank",
  Hash: "Hash",
  ListChecks: "ListChecks",
  Redo2: "ArrowUUpRight",
  SlidersHorizontal: "SlidersHorizontal",
  Undo2: "ArrowUUpLeft",
  VolumeX: "SpeakerX",
  // Chat platform (merged from PaiChat)
  Book: "Book",
  BookText: "BookOpenText",
  BrainCircuit: "Brain",
  Briefcase: "Briefcase",
  Coffee: "Coffee",
  FolderOpen: "FolderOpen",
  ImageOff: "ImageBroken",
  LayoutDashboard: "SquaresFour",
  Lightbulb: "Lightbulb",
  MessagesSquare: "Chats",
  PanelLeft: "SidebarSimple",
  Paperclip: "Paperclip",
  Plug: "Plug",
  Smile: "Smiley",
  SmilePlus: "Smiley",
};

function verify() {
  const missing = [];
  for (const [lucide, ph] of Object.entries(map)) {
    if (!(ph in Phosphor)) missing.push({ lucide, ph });
  }
  if (missing.length) {
    console.error("Missing Phosphor exports:", missing);
    process.exit(1);
  }
}

function main() {
  verify();

  const outPath = path.join(root, "client/src/lib/lucide-react.tsx");
  const lines = [];
  lines.push(`/**`);
  lines.push(` * Phosphor icons exposed under legacy \`lucide-react\` names (Vite alias).`);
  lines.push(` * @see vite.config.ts — resolve.alias["lucide-react"]`);
  lines.push(` */`);
  lines.push(`import { forwardRef } from "react";`);
  lines.push(`import type { IconProps } from "@phosphor-icons/react";`);
  lines.push(`import { CircleNotch } from "@phosphor-icons/react";`);
  lines.push(`import type { Icon as PhosphorIcon } from "@phosphor-icons/react";`);
  lines.push(``);
  lines.push(`export type LucideIcon = PhosphorIcon;`);
  lines.push(``);
  lines.push(
    `/** Matches Lucide's spinning loader usage (\`animate-spin\`). */`,
  );
  lines.push(`export const Loader2 = forwardRef<SVGSVGElement, IconProps>(`);
  lines.push(`  function Loader2(props, ref) {`);
  lines.push(
    `    const { className, ...rest } = props;`,
  );
  lines.push(
    `    return (`,
  );
  lines.push(
    `      <CircleNotch`,
  );
  lines.push(
    `        ref={ref}`,
  );
  lines.push(
    `        weight="regular"`,
  );
  lines.push(
    `        {...rest}`,
  );
  lines.push(
    `        className={["animate-spin", className].filter(Boolean).join(" ")}`,
  );
  lines.push(
    `      />`,
  );
  lines.push(
    `    );`,
  );
  lines.push(`  },`);
  lines.push(`);`);
  lines.push(`Loader2.displayName = "Loader2";`);
  lines.push(``);

  const phosphorImports = new Set(Object.values(map));
  const importList = [...phosphorImports].sort();

  lines.push(`export {`);
  for (const lucide of Object.keys(map).sort()) {
    const ph = map[lucide];
    if (lucide === "XIcon") {
      lines.push(`  ${ph} as XIcon,`);
    } else {
      lines.push(`  ${ph} as ${lucide},`);
    }
  }
  lines.push(`} from "@phosphor-icons/react";`);

  fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
  console.log("Wrote", outPath);
}

main();
