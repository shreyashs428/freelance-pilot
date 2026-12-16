import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

const baseComponents: Components = {
  a: ({ href, children, ...props }) => (
    <a href={href} target={href?.startsWith('http') ? '_blank' : undefined} rel="noreferrer noopener" {...props}>
      {children}
    </a>
  ),
}

export const Markdown = memo(function Markdown({
  children,
  className,
  components,
}: {
  children: string
  className?: string
  components?: Components
}) {
  return (
    <div className={cn('prose-fp', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ ...baseComponents, ...components }}>
        {children}
      </ReactMarkdown>
    </div>
  )
})
