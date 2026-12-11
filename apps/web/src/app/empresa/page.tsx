'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@gestor-granja/ui';
import { AdminShell } from '@/components/admin-shell';
import { PageIntro } from '@/components/crud';
import { ErrorBox, Field, PageCard, SubmitButton, inputClass } from '@/components/ui-parts';
import { useCompanyLogoUrl } from '@/hooks/use-company-logo-url';
import { dispatchCompanyBrandingUpdated } from '@/hooks/use-company-branding';
import { apiFetch, apiUpload } from '@/lib/api';
import { errorMessage } from '@/lib/labels';
import { readSession, sessionHasPermission } from '@/lib/session';
import { ClaudeConnections } from './claude-connections';

type Company = {
  id: string;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  stateReg: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  taxRegime: number | null;
  cnae: string | null;
  municipalIbgeCode: string | null;
  street: string | null;
  addressNumber: string | null;
  district: string | null;
  veterinarianName: string | null;
  veterinarianCrmv: string | null;
  salesDeskMode: 'DAILY_CASH' | 'DAY_SALES';
  claudeConnectorEnabled?: boolean;
  claudeConnectorAvailable?: boolean;
};

export default function EmpresaPage() {
  const [company, setCompany] = useState<Company | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [logoFilePreview, setLogoFilePreview] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const serverLogoUrl = useCompanyLogoUrl(company?.logoUrl);
  const logoPreview = logoFilePreview ?? serverLogoUrl;
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoOk, setLogoOk] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [canManageClaude, setCanManageClaude] = useState(false);
  const [canToggleClaude, setCanToggleClaude] = useState(false);

  const load = useCallback(() => {
    void apiFetch<Company>('/v1/cadastros/company').then(setCompany);
  }, []);

  useEffect(() => {
    load();
    const session = readSession();
    setCanManageClaude(sessionHasPermission(session, 'cadastros.write'));
    setCanToggleClaude(session?.permissions.includes('*') === true);
  }, [load]);

  useEffect(() => {
    if (!logoFile) {
      setLogoFilePreview(null);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const fd = new FormData(e.currentTarget);
    const body = {
      legalName: String(fd.get('legalName') ?? '').trim(),
      tradeName: String(fd.get('tradeName') ?? '').trim() || null,
      cnpj: String(fd.get('cnpj') ?? '').trim(),
      stateReg: String(fd.get('stateReg') ?? '').trim() || null,
      address: String(fd.get('address') ?? '').trim() || null,
      city: String(fd.get('city') ?? '').trim() || null,
      state: String(fd.get('state') ?? '').trim().toUpperCase() || null,
      zipCode: String(fd.get('zipCode') ?? '').trim() || null,
      phone: String(fd.get('phone') ?? '').trim() || null,
      email: String(fd.get('email') ?? '').trim() || null,
      taxRegime: fd.get('taxRegime') ? Number(fd.get('taxRegime')) : null,
      cnae: String(fd.get('cnae') ?? '').trim() || null,
      municipalIbgeCode: String(fd.get('municipalIbgeCode') ?? '').trim() || null,
      street: String(fd.get('street') ?? '').trim() || null,
      addressNumber: String(fd.get('addressNumber') ?? '').trim() || null,
      district: String(fd.get('district') ?? '').trim() || null,
      veterinarianName: String(fd.get('veterinarianName') ?? '').trim() || null,
      veterinarianCrmv: String(fd.get('veterinarianCrmv') ?? '').trim() || null,
      salesDeskMode: fd.get('salesDeskMode') === 'DAY_SALES' ? 'DAY_SALES' : 'DAILY_CASH',
      ...(company?.claudeConnectorAvailable && canToggleClaude
        ? { claudeConnectorEnabled: fd.get('claudeConnectorEnabled') === 'on' }
        : {}),
    };
    try {
      const updated = await apiFetch<Company>('/v1/cadastros/company', {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setCompany(updated);
      setSaved(true);
      dispatchCompanyBrandingUpdated();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function uploadLogo() {
    setLogoError(null);
    setLogoOk(false);
    if (!logoFile) {
      setLogoError('Selecione um arquivo de imagem antes de enviar.');
      return;
    }
    setLogoUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', logoFile);
      const updated = await apiUpload<Company>('/v1/cadastros/company/logo', fd);
      setCompany(updated);
      setLogoFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setLogoOk(true);
      dispatchCompanyBrandingUpdated();
    } catch (err) {
      setLogoError(errorMessage(err));
    } finally {
      setLogoUploading(false);
    }
  }

  if (!company) {
    return (
      <AdminShell title="Empresa">
        <p className="text-sm text-slate-500">Carregando…</p>
      </AdminShell>
    );
  }

  return (
    <AdminShell title="Empresa">
      <PageIntro
        title="Cadastro da empresa"
        description="Dados da razão social, endereço e logo usados em relatórios e documentos."
      />
      <p className="mb-4 text-sm">
        <Link href="/empresa/fiscal" className="font-medium text-emerald-800 underline">
          Emissor fiscal (certificado, CSC, SEFAZ)
        </Link>
      </p>
      <ErrorBox message={error} />

      <PageCard title="Identidade visual">
        <ErrorBox message={logoError} />
        {logoOk ? <p className="mb-3 text-sm text-emerald-700">Logo enviado ao servidor.</p> : null}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div
            className="flex h-40 w-40 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-2"
            aria-hidden
          >
            {logoPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoPreview} alt="Logo da empresa" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-center text-xs text-slate-400">Sem logo</span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <Field label="Arquivo do logo">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className={`${inputClass} file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm`}
                onChange={(e) => {
                  setLogoOk(false);
                  setLogoError(null);
                  const f = e.target.files?.[0] ?? null;
                  setLogoFile(f);
                }}
              />
            </Field>
            <p className="text-xs text-slate-500">PNG, JPG, WebP ou SVG · máximo 2 MB</p>
            <Button
              type="button"
              variant="secondary"
              disabled={logoUploading || !logoFile}
              onClick={() => void uploadLogo()}
            >
              {logoUploading ? 'Enviando…' : 'Enviar logo para o servidor'}
            </Button>
          </div>
        </div>
      </PageCard>

      <form onSubmit={save}>
        <PageCard title="Identificação">
          <div className="grid gap-1 md:grid-cols-2 md:gap-x-6">
            <Field label="Razão social">
              <input name="legalName" className={inputClass} required defaultValue={company.legalName} />
            </Field>
            <Field label="Nome fantasia">
              <input name="tradeName" className={inputClass} defaultValue={company.tradeName ?? ''} />
            </Field>
            <Field label="CNPJ">
              <input
                name="cnpj"
                className={inputClass}
                required
                inputMode="numeric"
                defaultValue={company.cnpj}
              />
            </Field>
            <Field label="Inscrição estadual">
              <input name="stateReg" className={inputClass} defaultValue={company.stateReg ?? ''} />
            </Field>
            <Field label="CRT (regime tributário)">
              <select name="taxRegime" className={inputClass} defaultValue={company.taxRegime ?? ''}>
                <option value="">—</option>
                <option value="1">1 — Simples Nacional</option>
                <option value="2">2 — Simples (excesso sublimite)</option>
                <option value="3">3 — Regime normal</option>
              </select>
            </Field>
            <Field label="CNAE fiscal">
              <input name="cnae" className={inputClass} defaultValue={company.cnae ?? ''} placeholder="0115599" />
            </Field>
            <Field label="Código IBGE município">
              <input
                name="municipalIbgeCode"
                className={inputClass}
                defaultValue={company.municipalIbgeCode ?? ''}
                placeholder="1302603 (Manaus)"
              />
            </Field>
          </div>
        </PageCard>

        <PageCard title="Endereço">
          <div className="grid gap-1 md:grid-cols-2 md:gap-x-6">
            <div className="md:col-span-2">
              <Field label="Logradouro / endereço">
                <input name="address" className={inputClass} defaultValue={company.address ?? ''} />
              </Field>
            </div>
            <Field label="Logradouro (NF-e)">
              <input name="street" className={inputClass} defaultValue={company.street ?? ''} />
            </Field>
            <Field label="Número">
              <input name="addressNumber" className={inputClass} defaultValue={company.addressNumber ?? ''} />
            </Field>
            <Field label="Bairro">
              <input name="district" className={inputClass} defaultValue={company.district ?? ''} />
            </Field>
            <Field label="Cidade">
              <input name="city" className={inputClass} defaultValue={company.city ?? ''} />
            </Field>
            <Field label="UF">
              <input
                name="state"
                className={inputClass}
                maxLength={2}
                placeholder="SP"
                defaultValue={company.state ?? ''}
              />
            </Field>
            <Field label="CEP">
              <input name="zipCode" className={inputClass} inputMode="numeric" defaultValue={company.zipCode ?? ''} />
            </Field>
          </div>
        </PageCard>

        <PageCard title="Vendas">
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium text-slate-800">Como registrar o movimento do dia</legend>
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="salesDeskMode"
                value="DAILY_CASH"
                defaultChecked={company.salesDeskMode !== 'DAY_SALES'}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Usar Caixas Diários</span>
                <span className="block text-slate-500">
                  Abertura, fechamento e conferência de caixa, como está hoje.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="salesDeskMode"
                value="DAY_SALES"
                defaultChecked={company.salesDeskMode === 'DAY_SALES'}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Usar Vendas do Dia</span>
                <span className="block text-slate-500">
                  Sem abrir caixa. Vendas e despesas ficam agrupadas pela data, no horário de Manaus.
                </span>
              </span>
            </label>
          </fieldset>
        </PageCard>

        {company.claudeConnectorAvailable && canToggleClaude ? (
          <PageCard title="Claude">
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                name="claudeConnectorEnabled"
                defaultChecked={company.claudeConnectorEnabled === true}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Permitir o Claude nesta granja</span>
                <span className="block text-slate-500">
                  Cada pessoa entra com o próprio usuário. Desmarcado, o Claude não acessa esta granja.
                </span>
              </span>
            </label>
          </PageCard>
        ) : null}

        <PageCard title="Contato">
          <div className="grid gap-1 md:grid-cols-2 md:gap-x-6">
            <Field label="Telefone">
              <input name="phone" type="tel" className={inputClass} defaultValue={company.phone ?? ''} />
            </Field>
            <Field label="E-mail">
              <input name="email" type="email" className={inputClass} defaultValue={company.email ?? ''} />
            </Field>
            <Field label="Médico veterinário responsável">
              <input name="veterinarianName" className={inputClass} defaultValue={company.veterinarianName ?? ''} />
            </Field>
            <Field label="CRMV">
              <input name="veterinarianCrmv" className={inputClass} defaultValue={company.veterinarianCrmv ?? ''} />
            </Field>
          </div>
        </PageCard>

        {saved ? <p className="mb-4 text-sm text-emerald-700">Dados cadastrais salvos.</p> : null}
        <SubmitButton label="Salvar dados da empresa" />
      </form>
      {company.claudeConnectorAvailable && canManageClaude ? <ClaudeConnections /> : null}
    </AdminShell>
  );
}
