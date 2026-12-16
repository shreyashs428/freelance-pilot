import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

const baseComponents: Components = {
  // Pages own the single <h1>; a "# Title" inside user content keeps its look but becomes an <h2>.
  h1: ({ children, className, node: _node, ...props }) => (
    <h2 className={cn('md-h1', className)} {...props}>
      {children}
    </h2>
  ),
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
