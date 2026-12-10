import { redirect } from 'next/navigation'

export default async function SpecialMenuPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  redirect(`/order/${encodeURIComponent(slug || 'pm-zaika')}/menu`)
}
