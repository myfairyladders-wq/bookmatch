# 무료 외부 배포 안내 (AI API 키·유료 결제 없이 운영하기)

이 활동지 앱(**어떤 책 좋아하세요? — BOOKMATCH 전략으로 나의 책 취향 찾기**)은 앱 내부에서 유료/외부 AI API를 전혀 호출하지 않으며, 학생이 만든 **BOOKMATCH 조합 요청문만 복사해 학교에서 사용하는 생성형 AI 채팅에 붙여 넣는 방식**으로 동작합니다.

---

## 준비물 (모두 무료, 카드 등록 불필요)

1. **GitHub 계정** (`https://github.com`)
2. **Render 계정** (`https://render.com` — GitHub 계정으로 로그인, **Free** 요금제 선택)
3. **(권장) Upstash 무료 저장소** (`https://upstash.com`)
   - Render 무료 서버는 15분 동안 접속이 없으면 잠자기 상태로 전환되며 임시 파일이 초기화됩니다.
   - 여러 차시에 걸쳐 학생 활동 기록과 발급한 접속 코드가 계속 유지되도록 Upstash 무료 Redis 데이터베이스를 연결해 두시면 좋습니다(카드 등록 없이 무료).

---

## 1단계 · 무료 저장소 만들기 (Upstash, 약 2분)

1. [Upstash](https://upstash.com)에 Google 또는 GitHub 계정으로 로그인합니다.
2. **Create Database**를 누르고 이름(예: `reading-notes`)과 가까운 리전(예: `ap-northeast-1` Tokyo)을 선택한 뒤 **Free** 플랜으로 생성합니다.
3. 생성된 화면의 **REST API** 항목에서 아래 2개 값을 복사해 둡니다.
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

---

## 2단계 · 프로젝트 코드를 GitHub에 올리기

1. AI Studio 화면 오른쪽 상단의 **다운로드(Download / Export ZIP)** 아이콘을 눌러 프로젝트 ZIP 파일을 내려받고, 내 컴퓨터에 압축을 풉니다.
   - *(AI Studio에서 GitHub 연동 아이콘이 보이는 경우 바로 GitHub 저장소로 내보낼 수도 있습니다.)*
2. [GitHub](https://github.com)에 로그인한 뒤 오른쪽 위 **+ → New repository**를 눌러 새 저장소(**Private** 권장)를 만듭니다.
3. 아래 두 방법 중 편한 방식으로 코드를 올립니다. (`node_modules`, `dist`, `.env*`, `data/` 폴더는 제외하며 `.gitignore`에 이미 설정되어 있습니다.)
   - **방법 A (웹 브라우저에서 바로 올리기 — 가장 쉬움)**
     1. 만든 GitHub 저장소 화면에서 **uploading an existing file** 링크를 클릭합니다.
     2. 압축 푼 폴더 안의 파일과 하위 폴더(`src`, `public`, `package.json`, `server.ts` 등)를 드래그해 올리고 **Commit changes**를 누릅니다.
   - **방법 B (터미널/Git 명령어 사용)**
     ```bash
     git init
     git add .
     git commit -m "init"
     git branch -M main
     git remote add origin https://github.com/<내_아이디>/<저장소_이름>.git
     git push -u origin main
     ```
> **참고:** 이 앱은 학생 기록 저장·교사 반별 취합 서버(`server.ts`)를 포함하므로 **GitHub Pages(정적 호스팅)만으로는 저장 기능이 동작하지 않습니다.** GitHub에 올린 뒤 아래 3단계처럼 **Render(무료)**에 연결해 배포해야 학생들이 접속·저장할 수 있습니다.

---

## 3단계 · Render에서 무료 웹 서버 배포하기

1. [Render 대시보드](https://dashboard.render.com)에서 **New + → Web Service** (또는 `render.yaml`을 이용한 **Blueprint**)를 선택합니다.
2. GitHub 저장소를 연결하고 **Instance Type**을 **Free ($0/month)**로 선택합니다.
3. 빌드/실행 설정:
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
4. **Environment Variables** 설정:
   - `NODE_ENV` = `production`
   - `TEACHER_PASSCODE` = *(교사용 취합 페이지 비밀번호, 4자 이상)*
   - `UPSTASH_REDIS_REST_URL` = *(Upstash에서 복사한 URL)*
   - `UPSTASH_REDIS_REST_TOKEN` = *(Upstash에서 복사한 Token)*
5. **Deploy Web Service**를 누르면 `https://....onrender.com` 주소가 생성됩니다. 이 주소를 학생들에게 공유하면 됩니다.

---

## 4단계 · 수업 중 활용 및 교사용 취합

1. 학생들은 공유받은 주소로 접속해 **학번 + 이름**을 입력하고 활동지를 작성·제출하며, 필요 시 상단이나 3단계 하단의 **PDF 저장** 버튼으로 본인 활동지를 PDF로 보관할 수 있습니다.
2. 선생님은 화면 오른쪽 위의 **교사용 취합** 버튼을 누르고 `TEACHER_PASSCODE`로 로그인해 반별 제출 현황을 확인하고 문서(`.doc` / `.csv` / `.txt`)로 내려받을 수 있습니다.
