export const DIPLOY_BRAND = {
  name: 'Paicall',
  company: 'Paisol Technology',
  website: '',
  email: '',
  copyright: '',
  product: 'Paicall'
} as const;

export const DIPLOY_VERSION = {
  core: '1.0.0',
  api: 'v1',
  build: process.env.BUILD_NUMBER || 'dev'
} as const;

export const DIPLOY_HEADERS = {
  author: 'X-Author',
  version: 'X-Api-Version',
  requestId: 'X-Request-Id'
} as const;
