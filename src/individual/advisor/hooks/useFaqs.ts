/**
 * @module advisor/hooks/useFaqs
 * @description The common questions of the client's country.
 * @owner Ficium Engineering
 */

import { useQuery } from '@tanstack/react-query'
import { useHome } from '@/shared/settings/home'
import { listFaqs } from '../api/faqs'

export function useFaqs() {
  const { country } = useHome()
  return useQuery({ queryKey: ['faqs', country], queryFn: () => listFaqs(country), staleTime: 10 * 60_000 })
}
