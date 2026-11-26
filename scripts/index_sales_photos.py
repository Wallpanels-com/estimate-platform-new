"""Build the complete Drive photo search index from a recursively paginated manifest.

Offline tooling only: pip install open_clip_torch. No ML runtime is deployed.
Usage: python scripts/index_sales_photos.py MANIFEST THUMBNAILS OUTPUT
The manifest must contain complete=true, files and folders, from Drive listing.
Every photo must have a decoded thumbnail before publishing the index.
"""
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import open_clip
import torch
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CONCEPTS = ROOT / 'apps/backend/app/data/sales_photos/concepts.json'


def main():
    manifest_path, thumbnail_path, output_path = map(Path, sys.argv[1:])
    manifest = json.loads(manifest_path.read_text())
    assert manifest['complete'], 'Do not publish an incomplete traversal'
    photos = [p for p in manifest['files'] if p['mime_type'].startswith('image/')]
    assert len({p['id'] for p in photos}) == len(photos)
    assert all((thumbnail_path / (p['id'] + '.jpg')).is_file() for p in photos)
    concepts = json.loads(CONCEPTS.read_text())
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    model, _, transform = open_clip.create_model_and_transforms(
        'ViT-B-32', pretrained='openai', force_quick_gelu=True, device=device)
    tokenizer = open_clip.get_tokenizer('ViT-B-32')
    model.eval()
    with torch.inference_mode():
        prompts = [prompt for c in concepts for prompt in (
            'A photo of ' + c['label'] + '.', 'An interior with ' + c['label'] + '.',
            'A photograph of ' + c['prompt'] + '.')]
        text = model.encode_text(tokenizer(prompts).to(device))
        text /= text.norm(dim=-1, keepdim=True)
        text = text.reshape(len(concepts), 3, -1).mean(dim=1)
        text /= text.norm(dim=-1, keepdim=True)
    old = {p['id']: p for p in json.loads((CONCEPTS.parent / 'catalog.json').read_text())}
    entries = []
    for start in range(0, len(photos), 32):
        batch = photos[start:start + 32]
        images = []
        for photo in batch:
            path = thumbnail_path / (photo['id'] + '.jpg')
            with Image.open(path) as image:
                images.append(transform(image.convert('RGB')))
        with torch.inference_mode():
            features = model.encode_image(torch.stack(images).to(device))
            features /= features.norm(dim=-1, keepdim=True)
            scores = (features @ text.T).cpu().tolist()
        for photo, values in zip(batch, scores):
            subjects = sorted((i for i, c in enumerate(concepts) if c['kind'] == 'subject'), key=lambda i: values[i], reverse=True)[:3]
            finishes = sorted((i for i, c in enumerate(concepts) if c['kind'] == 'finish'), key=lambda i: values[i], reverse=True)[:2]
            tags = ', '.join(concepts[i]['label'] for i in subjects + finishes)
            entries.append({**photo,
                'description': old.get(photo['id'], {}).get('description') or 'Visual search suggestions: ' + tags,
                'scores': [round(v, 5) for v in values],
                'sha256': hashlib.sha256((thumbnail_path / (photo['id'] + '.jpg')).read_bytes()).hexdigest(),
            })
        print(f'Visually indexed {len(entries)}/{len(photos)} ({device})', flush=True)
        # Resumable evidence without publishing a partial production catalogue.
        output_path.with_suffix('.progress.json').write_text(json.dumps(entries))
    output = {'version': 1, 'root_id': manifest['root_id'], 'indexed_at': datetime.now(timezone.utc).isoformat(),
              'folder_count': len(manifest['folders']), 'photo_count': len(entries),
              'excluded_non_images': len(manifest['files']) - len(entries),
              'model': 'OpenAI CLIP ViT-B-32 (three prompt ensemble)', 'concept_keys': [c['key'] for c in concepts],
              'folders': manifest['folders'], 'photos': entries}
    output_path.write_text(json.dumps(output, ensure_ascii=False, separators=(',', ':')) + '\n')
    output_path.with_suffix('.progress.json').unlink(missing_ok=True)
    print(f'Complete: {len(entries)} photos, {len(manifest["folders"])} folders -> {output_path}', flush=True)


if __name__ == '__main__':
    main()
