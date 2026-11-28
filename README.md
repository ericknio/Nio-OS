# Nio-OS 🛠️

> **Sistema de código aberto para Gestão de Ordens de Serviço, Estoque Técnico e Vendas em Assistências Técnicas.**

![Versão](https://img.shields.io/badge/versão-0.1.6-blue.svg)
![Electron](https://img.shields.io/badge/Electron-43.2.0-47848F.svg?logo=electron&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16.4.6-black.svg?logo=next.js&logoColor=white)
![React](https://img.shields.io/badge/React-19.2.4-61DAFB.svg?logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/Database-SQLite%20Offline-003B57.svg?logo=sqlite&logoColor=white)
![Prisma](https://img.shields.io/badge/ORM-Prisma%206.19.3-2D3748.svg?logo=prisma&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-v4-38B2AC.svg?logo=tailwind-css&logoColor=white)

---

## 📌 Visão Geral da Arquitetura

O **Nio-OS** é um app desktop (Electron + Next.js + SQLite) 100% local: os dados ficam no PC do lojista, sem nuvem e sem licença. Vários computadores da loja podem usar o mesmo banco pela rede local (modo Servidor / Cliente).

---

## ✨ Módulos e Recursos Principais

### 🖥️ 1. Sistema Desktop Local (Assistência Técnica)
- **Ordens de Serviço (O.S.):**
  - Cadastro completo, acompanhamento por etapas e prazos.
  - Anexos fotográficos do aparelho na entrada e na saída.
  - Observações internas confidenciais e histórico de auditoria.
  - Pagamentos múltiplos e parciais.
  - Termo de garantia e recibo em PDF com QR Code de validação.
- **Estoque Técnico Avançado:**
  - Reserva automática de peças vinculadas à O.S.
  - Estornos e cancelamentos com devolução controlada ao estoque.
  - Apuração de lucro real por O.S. descontando o custo das peças.
  - Apuração e relatório de comissão por técnico responsável.
- **Produtos, Balcão & PDV:**
  - Controle de estoque geral, ponto de reposição e vendas rápidas no balcão.
- **Rede Local Multi-máquinas (LAN):**
  - **Modo Servidor:** centraliza o banco SQLite e abre portas com segurança no Windows Firewall.
  - **Modo Cliente:** conecta terminais de atendimento (recepção/bancada) ao servidor via Token LAN seguro.
- **Código Aberto & Segurança:**
  - O desktop é open-source e não exige licença nem ativação (o login na nuvem foi removido).
  - Isolamento seguro de dados: banco de dados SQLite local protegido no diretório `%LOCALAPPDATA%\Nio-OS\data\nio-os.db`.
- **Backup & Restauração:**
  - Rotinas automatizadas de cópia de segurança e restauração do banco SQLite e arquivos de mídia.

---

## 🚀 Como Executar o Projeto

### Pré-requisitos
- **Node.js**: Versão 20 ou superior (recomendado 20.x ou 22.x LTS)
- **Git**
- **Sistema Operacional**: Windows 10/11 (para build do Electron e instalador `.exe`)

---

### A. Executando o Desktop em Desenvolvimento

1. **Instalar dependências:**
   ```powershell
   npm install
   ```

2. **Gerar artefatos do Prisma (SQLite Local):**
   ```powershell
   npm run prisma:generate
   ```

3. **Executar em modo Web Dev:**
   ```powershell
   npm run dev
   ```
   Acesse: `http://localhost:3000`

4. **Executar com o Electron Desktop:**
   ```powershell
   npm run desktop
   ```

---

### B. Executando em Rede Local (LAN)

- **Modo Servidor (Máquina Principal):**
  ```powershell
  npm run desktop:servidor
  ```

- **Modo Cliente (Terminais de Recepção / Bancada):**
  ```powershell
  npm run desktop:cliente
  ```

No app instalado pelo `.exe`, o modo é escolhido na tela inicial.

---

### C. Build e Empacotamento do Instalador Desktop

Para gerar o instalador limpo de produção (`Nio-OS Setup 0.1.6.exe`):

```powershell
npm run desktop:instalador
```
> **Nota:** O instalador compilado é gerado na pasta `release/` local. Essa pasta é mantida exclusivamente no seu PC físico e ignorada pelo Git para não sobrecarregar o repositório.

### D. Testes

```powershell
npm test
```

---

## 📂 Estrutura do Repositório

```txt
Nio-OS/
├── app/                  # Rotas, páginas e layout Next.js do Desktop
├── desktop/              # Processo principal do Electron (main.cjs, preload, rede LAN)
├── docs/                 # Relatório de auditoria
├── lib/                  # Regras de negócio, cálculo de O.S., estoque técnico e segurança
├── prisma/               # Schema do banco SQLite local
├── scripts/              # Backup, migrador de schema, seed do instalador e testes
├── .gitignore            # Exclusão estrita de binários (release/), temporários (lixo/) e bancos reais
└── package.json          # Metadados e scripts de automação do Nio-OS
```

---

## 🔒 Segurança, Privacidade e LGPD

- **Bancos Locais Protegidos:** O banco de produção `data/nio-os.db` contendo informações reais de clientes e valores financeiros permanece **exclusivamente no computador local**, nunca sendo enviado ao repositório remoto.
- **Instaladores e Mídias:** As pastas `release/` e `lixo/` são estritamente mantidas no ambiente local.
- **Versionamento Seguro:** Cada alteração no código-fonte é versionada de forma descritiva, rastreável e sincronizada diretamente com o GitHub.

---


Se gostou e quiser ajudar, Agradeço : Nio

Chave pix : 4fdb8a8c-3e95-4d9d-89bf-01969a802438
<img width="500" height="450" alt="98f8d927-e3dc-40d7-8f6c-10bd331f5ddd" src="https://github.com/user-attachments/assets/230f7082-7b61-4eeb-825e-18b421b5c06b" />

## 📄 Licença e Propriedade

Copyright © 2026 **Nio-OS**. Todos os direitos reservados.
Desenvolvido para assistências técnicas e centros de reparo.
