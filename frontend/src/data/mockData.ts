import { StarterPrompt } from '../types';

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    title: 'Supported technologies',
    description: 'Overview of manufacturing processes and CAD formats',
    prompt: 'What manufacturing technologies and CAD file formats are supported?',
  },
  {
    title: 'Quotation workflow',
    description: 'Step-by-step path from CAD upload to supplier order',
    prompt: 'Walk me through the end-to-end quotation workflow.',
  },
  {
    title: 'DFM guidelines',
    description: 'Key design rules before submitting parts for quoting',
    prompt: 'What are the main design-for-manufacturing checks applied to uploaded parts?',
  },
  {
    title: 'Authentication & security',
    description: 'How user access and files are protected on the platform',
    prompt: 'How does the platform handle authentication and background job processing?',
  },
];
