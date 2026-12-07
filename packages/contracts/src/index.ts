/** Display order of the style grid. */
export const STYLE_IDS = ['watercolor', 'lineart', 'collage', 'doodle', 'blackboard', 'crayon', 'oilpaint', 'tag', 'tile', 'newspaper', 'gentle-sign', 'comic-angel', 'red-masthead', 'sugar-rush', 'sketch-diary', 'geometric-storybook'] as const;
export type StyleId = (typeof STYLE_IDS)[number];
export type ExportVariant = 'composite' | 'painting';
export type JobStatus =
  | 'queued'
  | 'preparing'
  | 'generating'
  | 'persisting'
  | 'composing'
  | 'succeeded'
  | 'failed'
  | 'outcome_unknown'
  | 'superseded';
export const ACTIVE_STATUSES: JobStatus[] = [
  'queued',
  'preparing',
  'generating',
  'persisting',
  'composing',
  'outcome_unknown',
];
export const STYLE_COPY = {
  watercolor: {
    id: 'watercolor' as const,
    name: '风景成诗',
    subtitle: '水彩留白',
    description: '把旅途的一刻，画在纸上。',
    button: '用这款水彩',
    example: '/assets/watercolor.jpg',
  },
  lineart: {
    id: 'lineart' as const,
    name: '心动画页',
    subtitle: '线稿手账',
    description: '把一起的瞬间，留成一页纪念。',
    button: '用这款线稿',
    example: '/assets/lineart.jpg',
  },
  collage: {
    id: 'collage' as const,
    name: '纸上时光',
    subtitle: '纸纹海报',
    description: '把喜欢的一刻，做成海报。',
    button: '用这款海报',
    example: '/assets/collage.jpg',
  },
  doodle: {
    id: 'doodle' as const,
    name: '涂鸦漫游',
    subtitle: '手绘涂鸦照',
    description: '真实的你，走进涂鸦世界。',
    button: '用这款涂鸦',
    example: '/assets/doodle.jpg',
  },
  blackboard: {
    id: 'blackboard' as const,
    name: '粉笔旧时',
    subtitle: '黑板粉笔画',
    description: '把眼前的一刻，留在旧黑板上。',
    button: '用这款粉笔画',
    example: '/assets/blackboard.jpg',
  },
  crayon: {
    id: 'crayon' as const,
    name: '蜡笔拾光',
    subtitle: '粗蜡笔手账',
    description: '把喜欢的一刻，画成闪亮手账。',
    button: '用这款蜡笔画',
    example: '/assets/crayon.jpg',
  },
  oilpaint: {
    id: 'oilpaint' as const,
    name: '油彩留光',
    subtitle: '颜料油画',
    description: '把喜欢的一刻，留在层叠油彩里。',
    button: '用这款油画',
    example: '/assets/oilpaint.jpg',
  },
  tag: {
    id: 'tag' as const,
    name: '纸间心意',
    subtitle: '北欧手绘吊牌',
    description: '把喜欢的主角，画成一张纸吊牌。',
    button: '用这款吊牌',
    example: '/assets/tag.jpg',
  },
  tile: {
    id: 'tile' as const,
    name: '窗映旅途',
    subtitle: '彩色玻璃窗',
    description: '把眼前的风景，镶成一扇彩色玻璃窗。',
    button: '用这款彩色玻璃窗',
    example: '/assets/tile.jpg',
  },
  newspaper: {
    id: 'newspaper' as const,
    name: '小事头版',
    subtitle: '报纸风',
    description: '把生活里的一件小事，印成一张旧报剪报。',
    button: '用这款报纸风',
    example: '/assets/newspaper.jpg',
  },
  'gentle-sign': {
    id: 'gentle-sign' as const,
    name: '路边小事',
    subtitle: '温柔警示牌',
    description: '把照片里的小事，画成一块路边警示牌。',
    button: '用这款警示牌',
    example: '/assets/gentle-sign.jpg',
  },
  'comic-angel': {
    id: 'comic-angel' as const,
    name: '天使入镜',
    subtitle: '实景漫画天使',
    description: '保留原穿搭，给照片添上漫画线条和小翅膀。',
    button: '用这款漫画天使',
    example: '/assets/comic-angel.jpg',
  },
  'red-masthead': {
    id: 'red-masthead' as const,
    name: '红字封面',
    subtitle: '红字杂志封面',
    description: '保留原穿搭，把照片做成大红刊名的时尚杂志封面。',
    button: '用这款红字封面',
    example: '/assets/red-masthead.jpg',
  },
  'sugar-rush': {
    id: 'sugar-rush' as const,
    name: '糖分过载',
    subtitle: '糖分过载海报',
    description: '把原穿搭印进蓝底黄字的复古糖果海报。',
    button: '用这款糖果海报',
    example: '/assets/sugar-rush.jpg',
  },
  'sketch-diary': {
    id: 'sketch-diary' as const,
    name: '手绘小记',
    subtitle: '手绘小记',
    description: '把照片里的主体和关键道具画成清爽的白底手账插画。',
    button: '用这款手绘小记',
    example: '/assets/sketch-diary.jpg',
  },
  'geometric-storybook': {
    id: 'geometric-storybook' as const,
    name: '蜡笔小像',
    subtitle: 'Q 版手绘胸像',
    description: '用粗蜡笔画出圆润可爱的你。',
    button: '用这款手绘',
    example: '/assets/geometric-storybook.jpg',
  },
};
export interface StyleSummary {
  id: StyleId;
  name: string;
  subtitle: string;
  description: string;
  button: string;
  example: string;
  enabled: boolean;
  version: string;
  supportedRatios: string[];
}
export interface ApiError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}
export interface JobDto {
  id: string;
  status: JobStatus;
  styleId: StyleId;
  workId: string | null;
  preferredExportVariant: ExportVariant;
  sourceAssetId: string;
  sourceUrl?: string;
  workRemoved?: boolean;
  error: ApiError | null;
  supersededByJobId?: string | null;
  retryAfterMs: number;
  requestedAt: string;
}
export interface AssetDto {
  id: string;
  state: string;
  previewUrl?: string;
  width?: number;
  height?: number;
  error?: ApiError;
}
export interface UploadDto {
  id: string;
  assetId: string;
  state: string;
  error?: ApiError;
}
export interface UploadTicket extends UploadDto {
  ticket: string;
  uploadUrl: string;
  expiresAt: string;
}
export interface WorkDto {
  id: string;
  styleId: StyleId;
  styleName: string;
  styleSubtitle: string;
  createdAt: string;
  thumbnailUrl: string;
  compositeUrl: string;
  paintingUrl?: string;
  sourceAssetId: string;
  preferredExportVariant: ExportVariant;
}
export interface DateGroup {
  dateKey: string;
  relativeLabel: string;
  dateLabel: string;
  weekdayLabel: string;
  count: number;
  coverWork: WorkDto;
}
export interface GroupResponse {
  month: string;
  timeZone: string;
  serverNow: string;
  libraryRevision: number;
  groups: DateGroup[];
}
export interface AlbumResponse {
  date: string;
  timeZone: string;
  total: number;
  libraryRevision: number;
  snapshotAt: string;
  nextCursor: string | null;
  works: WorkDto[];
  dateLabel: string;
  weekdayLabel: string;
}
export interface ExportDto {
  url: string;
  mimeType: string;
  width: number;
  height: number;
  expiresAt: string;
  filename: string;
}
export const STAGE_COPY: Record<JobStatus, string> = {
  queued: '排队中',
  preparing: '准备照片',
  generating: '正在绘制',
  persisting: '整理画作',
  composing: '制作完整作品',
  succeeded: '作品完成',
  failed: '创作未完成',
  outcome_unknown: '结果尚未确认',
  superseded: '已开始新的创作',
};
export function backCardCount(count: number) {
  return Math.min(Math.max(count - 1, 0), 2);
}
// Generation credits. Prices are placeholders until the merchant pricing is final.
export interface CreditPackage {
  id: string;
  name: string;
  credits: number;
  bonus: number;
  priceFen: number;
  tag: string;
}
export const CREDIT_PACKAGES: CreditPackage[] = [
  { id: 'starter', name: '轻享', credits: 10, bonus: 0, priceFen: 600, tag: '' },
  { id: 'popular', name: '畅享', credits: 30, bonus: 5, priceFen: 1500, tag: '最受欢迎' },
  { id: 'pro', name: '尽享', credits: 80, bonus: 20, priceFen: 3500, tag: '更划算' },
];
export type PaymentProvider = 'wechat' | 'mock' | 'none';
export type LedgerKind = 'purchase' | 'generation' | 'free' | 'grant' | 'refund';
export interface AccountDto {
  creditsEnabled: boolean;
  freeDaily: number;
  freeRemaining: number;
  balance: number;
  totalGenerated: number;
  worksCount: number;
  memberSince: string;
  paymentProvider: PaymentProvider;
  purchaseEnabled: boolean;
  freeResetsAt?: string;
  refundDebt?: number;
}
export interface CreditCatalogDto {
  packages: CreditPackage[];
  paymentProvider: PaymentProvider;
  purchaseEnabled: boolean;
  creditsEnabled: boolean;
  freeDaily: number;
}
export interface LedgerEntryDto {
  id: string;
  kind: LedgerKind;
  delta: number;
  balanceAfter: number;
  label: string;
  createdAt: string;
}
export interface CreditOrderDto {
  id: string;
  packageId: string;
  credits: number;
  amountFen: number;
  status: 'pending' | 'paid' | 'closed';
  provider: PaymentProvider;
  createdAt: string;
  paidAt: string | null;
  refundedFen?: number;
}
export interface WechatPaymentParams {
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}
export interface CreateOrderResponse {
  order: CreditOrderDto;
  payment: WechatPaymentParams | null;
}
export interface OrderStatusResponse {
  order: CreditOrderDto;
  account: AccountDto;
}
