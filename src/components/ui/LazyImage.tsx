'use client'

import { useState } from 'react'

/**
 * Progressive image with shimmer skeleton until decoded, async decoding,
 * priority hints, and clean fallback handling.
 */
export function LazyImage({
  src,
  fallbackSrc,
  alt,
  className = '',
  wrapperClassName = '',
  priority = false,
  width,
  height,
  onClick,
  darkVariant = 'royal',
}: {
  src: string
  fallbackSrc?: string
  alt: string
  className?: string
  wrapperClassName?: string
  priority?: boolean
  width?: number
  height?: number
  onClick?: () => void
  darkVariant?: 'royal' | 'slate'
}) {
  const [loaded, setLoaded] = useState(false)
  const [errored, setErrored] = useState(false)

  const resolvedSrc = errored && fallbackSrc ? fallbackSrc : src
  const shimmerClass = darkVariant === 'slate' ? 'skeleton-shimmer-slate' : 'skeleton-shimmer'

  return (
    <div className={`relative overflow-hidden ${wrapperClassName}`} onClick={onClick}>
      {!loaded && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 ${shimmerClass}`}
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedSrc}
        alt={alt}
        width={width}
        height={height}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : 'low'}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!errored && fallbackSrc && resolvedSrc !== fallbackSrc) {
            setErrored(true)
          } else {
            setLoaded(true)
          }
        }}
        className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  )
}
