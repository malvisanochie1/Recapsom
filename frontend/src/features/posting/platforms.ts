export interface Platform {
  id: 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'x';
  name: string;
  cut: 'full' | 'teaser';
  /** Posting from the app needs the platform to approve it first. */
  approval: string;
}

export const PLATFORMS: Platform[] = [
  { id: 'youtube', name: 'YouTube', cut: 'full', approval: 'Google API audit (free) to post publicly.' },
  { id: 'facebook', name: 'Facebook', cut: 'full', approval: 'Meta app review (free).' },
  { id: 'tiktok', name: 'TikTok', cut: 'teaser', approval: 'TikTok content posting audit (free).' },
  {
    id: 'instagram',
    name: 'Instagram',
    cut: 'teaser',
    approval: 'Creator account linked to a Facebook Page.',
  },
  { id: 'x', name: 'X', cut: 'teaser', approval: 'X API access; may be paid.' },
];

export function caption(result: {
  youtubeTitles: string[];
  description: string;
  hashtags: string[];
}): string {
  const title = result.youtubeTitles[0] ?? '';
  const tags = result.hashtags.map((tag) => `#${tag}`).join(' ');
  return [title, result.description, tags].filter(Boolean).join('\n\n');
}
