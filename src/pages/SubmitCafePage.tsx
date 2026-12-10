import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Globe,
  Link2,
  MessageCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import { BENGALURU_AREAS } from '../config/constants';
import { useCms } from '../context/CmsContext';
import { trackPlatformEvent } from '../utils/analytics';
import { buildWhatsAppUrl, safeExternalHttpUrl, useDocumentMeta } from '../utils/cafeHelpers';

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const maxSide = 1100;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        let output = canvas.toDataURL('image/jpeg', 0.78);
        if (output.length > 115000) {
          output = canvas.toDataURL('image/jpeg', 0.62);
        }
        if (output.length > 118000) {
          reject(new Error(`${file.name} is too large even after compression.`));
          return;
        }
        resolve(output);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function SubmitCafePage() {
  const { settings } = useCms();
  const [searchParams] = useSearchParams();
  const prefilledCafe = searchParams.get('cafe') ?? '';

  useDocumentMeta(
    `Know a Great Cafe? Suggest It! – ${settings.brand_name}`,
    'Suggest a Bengaluru cafe, share its area, website link, and photos, or report outdated Wi-Fi speeds, timings, or socket details.',
    {
      canonicalPath: '/submit',
      ogImage: settings.seo_og_image,
      allowIndexing: settings.seo_allow_indexing,
      googleSiteVerification: settings.google_site_verification,
    }
  );

  const [submissionType, setSubmissionType] = useState<'new' | 'update'>(
    prefilledCafe ? 'update' : 'new'
  );
  const [cafeName, setCafeName] = useState(prefilledCafe);
  const [area, setArea] = useState('');
  const [mapOrAddress, setMapOrAddress] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoNotice, setPhotoNotice] = useState('');
  const [wifiAndSockets, setWifiAndSockets] = useState('');
  const [notes, setNotes] = useState('');
  const [submitterName, setSubmitterName] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'sent' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (prefilledCafe) {
      setSubmissionType('update');
      setCafeName(prefilledCafe);
    }
  }, [prefilledCafe]);

  const handlePhotoFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = Math.max(0, 4 - photos.length);
    if (remaining === 0) {
      setPhotoNotice('Maximum 4 photos per cafe suggestion.');
      return;
    }

    setPhotoBusy(true);
    setPhotoNotice('');
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, remaining)) {
        const compressed = await compressImageToDataUrl(file);
        uploaded.push(compressed);
      }
      setPhotos((prev) => [...prev, ...uploaded].slice(0, 4));
    } catch (err) {
      setPhotoNotice(err instanceof Error ? err.message : 'Could not attach selected photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleAddPhotoUrl = () => {
    const cleaned = safeExternalHttpUrl(photoUrlInput);
    if (!cleaned) {
      setPhotoNotice('Enter a valid http:// or https:// image URL.');
      return;
    }
    if (photos.length >= 4) {
      setPhotoNotice('Maximum 4 photos per cafe suggestion.');
      return;
    }
    if (!photos.includes(cleaned)) {
      setPhotos((prev) => [...prev, cleaned]);
    }
    setPhotoUrlInput('');
    setPhotoNotice('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cafeName.trim() || (!area && !mapOrAddress.trim())) {
      setErrorMsg('Please enter the cafe name and select a Bengaluru area or Maps link.');
      setStatus('error');
      return;
    }
    if (!notes.trim()) {
      setErrorMsg('Please share a short note about what makes this cafe great or what changed.');
      setStatus('error');
      return;
    }
    const trimmedWebsite = websiteUrl.trim();
    if (trimmedWebsite && !safeExternalHttpUrl(trimmedWebsite)) {
      setErrorMsg('Website link must start with https:// or http://.');
      setStatus('error');
      return;
    }

    setStatus('submitting');
    setErrorMsg('');
    try {
      const res = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: submissionType === 'update' ? 'cafe_update' : 'cafe_suggest',
          cafeName: cafeName.trim(),
          area: area || 'Not specified',
          contactName: submitterName.trim() || 'Community Contributor',
          mapOrAddress: mapOrAddress.trim(),
          websiteUrl: trimmedWebsite,
          photos,
          wifiAndSockets: wifiAndSockets.trim(),
          notes: notes.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save submission.');
        setStatus('error');
        return;
      }
      trackPlatformEvent(
        'cafe_suggestion',
        `${cafeName.trim()} (${area || 'Bengaluru'})`,
        '/submit',
        {
          type: submissionType,
          has_website: Boolean(trimmedWebsite),
          photo_count: photos.length,
        }
      );
      setStatus('sent');
    } catch {
      setErrorMsg('Network error. Please try again.');
      setStatus('error');
    }
  };

  const waUrl = buildWhatsAppUrl(
    `CafeDesk ${submissionType === 'update' ? 'Update Report' : 'Cafe Suggestion'}: ${cafeName} (${area || 'Bengaluru'}) — ${notes}`,
    settings.whatsapp_number
  );

  const resetForm = () => {
    setStatus('idle');
    setCafeName('');
    setArea('');
    setMapOrAddress('');
    setWebsiteUrl('');
    setPhotos([]);
    setPhotoUrlInput('');
    setPhotoNotice('');
    setWifiAndSockets('');
    setNotes('');
    setSubmitterName('');
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-16 space-y-8">
      <div className="space-y-2.5">
        <span className="inline-block text-xs uppercase tracking-[0.14em] font-semibold text-[#1b4d3e]">
          Community Cafe Discovery
        </span>
        <h1 className="font-serif-display text-3xl sm:text-5xl font-semibold text-[#1c1613]">
          {submissionType === 'update' ? 'Report a Cafe Update' : 'Know a Great Cafe? Suggest It!'}
        </h1>
        <p className="text-base text-[#57493f] leading-relaxed">
          Help Bengaluru students, remote workers, and coffee lovers discover hidden study spots.
          Add the cafe&apos;s location, website link, and real photos for admin verification before
          publishing.
        </p>
      </div>

      {status === 'sent' ? (
        <div
          role="status"
          className="rounded-2xl border border-[#bbf7d0] p-6 sm:p-8 bg-[#ecfdf5] text-[#1b4d3e] space-y-4"
        >
          <div className="flex items-center gap-2 font-semibold text-lg">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            <span>Suggestion submitted to our admin verification queue!</span>
          </div>
          <p className="text-sm leading-relaxed">
            Our editorial team reviews every submitted cafe, website link, and photo before adding it
            to the live CafeDesk Bengaluru directory.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#1b4d3e] hover:bg-[#143a2f] text-white text-sm font-semibold transition-colors"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              <span>Also send via WhatsApp</span>
            </a>
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#d6cbba] text-[#1c1613] text-sm font-semibold hover:border-[#b45309] transition-colors"
            >
              Suggest another cafe
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 bg-white space-y-5 shadow-xs"
        >
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-[#57493f]">Submission Type</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-center gap-3 min-h-[48px] p-3.5 rounded-xl border cursor-pointer text-sm font-semibold transition-colors ${
                  submissionType === 'new'
                    ? 'border-[#b45309] bg-[#fffbeb] text-[#92400e]'
                    : 'border-[#e6ddd0] bg-[#faf7f2] text-[#57493f] hover:border-[#d6cbba]'
                }`}
              >
                <input
                  type="radio"
                  name="submissionType"
                  value="new"
                  checked={submissionType === 'new'}
                  onChange={() => setSubmissionType('new')}
                  className="accent-[#b45309]"
                />
                <span>Suggest a new cafe</span>
              </label>

              <label
                className={`flex items-center gap-3 min-h-[48px] p-3.5 rounded-xl border cursor-pointer text-sm font-semibold transition-colors ${
                  submissionType === 'update'
                    ? 'border-[#b45309] bg-[#fffbeb] text-[#92400e]'
                    : 'border-[#e6ddd0] bg-[#faf7f2] text-[#57493f] hover:border-[#d6cbba]'
                }`}
              >
                <input
                  type="radio"
                  name="submissionType"
                  value="update"
                  checked={submissionType === 'update'}
                  onChange={() => setSubmissionType('update')}
                  className="accent-[#b45309]"
                />
                <span>Report wrong info / correction</span>
              </label>
            </div>
          </fieldset>

          <div>
            <label htmlFor="sub-name" className="block text-xs font-semibold text-[#57493f] mb-1">
              Cafe Name *
            </label>
            <input
              id="sub-name"
              type="text"
              required
              value={cafeName}
              onChange={(e) => setCafeName(e.target.value)}
              placeholder="e.g. Third Wave Coffee — 12th Main"
              className="w-full h-11 px-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="sub-area" className="block text-xs font-semibold text-[#57493f] mb-1">
                Bengaluru Area / Neighbourhood *
              </label>
              <select
                id="sub-area"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="w-full h-11 px-3 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm font-medium text-[#1c1613] focus:outline-none focus:border-[#b45309]"
              >
                <option value="">Select Bengaluru area</option>
                {BENGALURU_AREAS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
                <option value="Other Bengaluru Area">Other Bengaluru area</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-map" className="block text-xs font-semibold text-[#57493f] mb-1">
                Google Maps Link or Street Address
              </label>
              <input
                id="sub-map"
                type="text"
                value={mapOrAddress}
                onChange={(e) => setMapOrAddress(e.target.value)}
                placeholder="Paste Maps link or nearby landmark"
                className="w-full h-11 px-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="sub-website" className="block text-xs font-semibold text-[#57493f] mb-1">
              Cafe Website or Instagram Link (optional)
            </label>
            <div className="relative">
              <Globe
                className="w-4 h-4 text-[#57493f] absolute left-3.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id="sub-website"
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://cafewebsite.in"
                className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
              />
            </div>
          </div>

          {/* Cafe Photos Upload & Links */}
          <div className="space-y-3 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#1c1613] flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                  <span>Real Cafe Photos (Optional · Up to 4)</span>
                </p>
                <p className="text-[11px] text-[#57493f]">
                  Upload genuine photos of seating, sockets, menu, or exterior—or paste an image link.
                </p>
              </div>
              <label className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-white border border-[#d6cbba] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] cursor-pointer transition-colors">
                <Plus className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                <span>{photoBusy ? 'Processing...' : 'Upload Photos'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={photoBusy || photos.length >= 4}
                  onChange={(e) => void handlePhotoFiles(e)}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Link2
                  className="w-3.5 h-3.5 text-[#57493f] absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="url"
                  value={photoUrlInput}
                  onChange={(e) => setPhotoUrlInput(e.target.value)}
                  placeholder="Or paste photo URL (https://...)"
                  aria-label="Photo URL"
                  className="w-full h-10 pl-8 pr-3 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613] focus:outline-none focus:border-[#b45309]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddPhotoUrl}
                disabled={!photoUrlInput.trim() || photos.length >= 4}
                className="h-10 px-4 rounded-lg bg-[#1c1613] hover:bg-[#3a2f28] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap transition-colors"
              >
                Add Link
              </button>
            </div>

            {photoNotice && <p className="text-xs font-medium text-[#b45309]">{photoNotice}</p>}

            {photos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                {photos.map((src, idx) => (
                  <div
                    key={`${src.slice(0, 32)}-${idx}`}
                    className="relative group aspect-[4/3] rounded-lg overflow-hidden border border-[#d6cbba] bg-white"
                  >
                    <img
                      src={src}
                      alt={`Suggested cafe photo ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove photo ${idx + 1}`}
                      className="absolute top-1.5 right-1.5 w-7 h-7 rounded-md bg-[#1c1613]/85 text-white flex items-center justify-center hover:bg-[#dc2626] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="sub-specs" className="block text-xs font-semibold text-[#57493f] mb-1">
              Wi-Fi, Charging Sockets, or Typical Cost (optional)
            </label>
            <input
              id="sub-specs"
              type="text"
              value={wifiAndSockets}
              onChange={(e) => setWifiAndSockets(e.target.value)}
              placeholder="e.g. Free Wi-Fi, wall sockets near window desks, ₹120 filter coffee"
              className="w-full h-11 px-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
            />
          </div>

          <div>
            <label htmlFor="sub-notes" className="block text-xs font-semibold text-[#57493f] mb-1">
              {submissionType === 'update'
                ? 'What changed or needs updating? *'
                : 'Why is this cafe great for studying, working, or relaxing? *'}
            </label>
            <textarea
              id="sub-notes"
              required
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Share timings, noise level, seating comfort, budget options, or correction details..."
              className="w-full p-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
            />
          </div>

          <div>
            <label htmlFor="sub-person" className="block text-xs font-semibold text-[#57493f] mb-1">
              Your Name (optional)
            </label>
            <input
              id="sub-person"
              type="text"
              value={submitterName}
              onChange={(e) => setSubmitterName(e.target.value)}
              placeholder="So our editorial team can thank you"
              className="w-full h-11 px-3.5 rounded-lg bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] focus:outline-none focus:border-[#b45309]"
            />
          </div>

          {status === 'error' && errorMsg && (
            <p role="alert" className="text-xs font-medium text-[#dc2626]">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={status === 'submitting'}
            className="inline-flex items-center justify-center w-full sm:w-auto min-h-[44px] px-7 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
          >
            {status === 'submitting' ? 'Submitting for Verification...' : 'Submit for Admin Review'}
          </button>
        </form>
      )}
    </div>
  );
}
