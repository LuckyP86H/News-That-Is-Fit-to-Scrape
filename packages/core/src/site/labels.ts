// The topic names readers see, in both languages. Pure.
import type { StoryCategory } from '../summary.ts';

export const CATEGORY_LABELS: Record<StoryCategory, { en: string; zh: string }> = {
  models: { en: 'Models', zh: '模型' },
  agents: { en: 'Agents', zh: '智能体' },
  infrastructure: { en: 'Infrastructure', zh: '基础设施' },
  products: { en: 'Products', zh: '产品' },
  research: { en: 'Research', zh: '研究' },
  policy: { en: 'Policy', zh: '政策' },
  business: { en: 'Business', zh: '商业' },
  other: { en: 'Other', zh: '其他' },
};
