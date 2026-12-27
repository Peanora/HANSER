import { useEffect, useState } from 'react';
import type { LocalImage } from './local-releases';

export function LocalPicture({ image, thumbnail }: { image: LocalImage; thumbnail?: boolean }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(image.blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  if (thumbnail) return src ? <img className="ps-local-thumb" src={src} alt="留档截图" loading="lazy" /> : null;
  return <figure>
    {src && <div className="ps-fullshot"><img src={src} alt={image.name} loading="lazy" /></div>}
    <figcaption>{image.name} · {image.verified ? '图片摘要匹配' : '清单未登记图片摘要'}</figcaption>
  </figure>;
}
