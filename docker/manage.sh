#!/usr/bin/env bash
# Admin tool for the ILD SemiSeg Tool. Run `./manage.sh help`.
# Works on Linux, macOS (bash 3.2) and Windows (Git Bash or WSL), with Docker or
# Podman (e.g. rootless, on a server without admin rights).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

USERS_FILE=users.generated.yml

die() { echo "Error: $*" >&2; exit 1; }
need_env() { [ -f .env ] || die "no .env yet - run ./manage.sh init first"; sync_env; }
# .env isn't in git, so a `git pull` never updates it. Settings added to
# .env.example since .env was made are appended with their default value, and
# models .env.example lists that MODELS= here doesn't are reported (not added -
# MODELS may leave some out on purpose). Once per run.
sync_env() {
  local key line added="" missing="" m
  [ -n "${ENV_SYNCED:-}" ] && return 0; ENV_SYNCED=1
  [ -f .env.example ] || return 0
  while IFS= read -r line; do
    key=${line%%=*}
    case "$key" in "" | \#* | *[!A-Z0-9_]*) continue ;; esac
    grep -q "^$key=" .env && continue
    [ -z "$added" ] && printf '\n# Added by manage.sh from .env.example (new settings)\n' >> .env
    echo "$line" >> .env; added="$added $key"
  done < .env.example
  [ -n "$added" ] && echo "Added new settings to .env (defaults from .env.example):$added"
  for m in $(sed -n 's/^MODELS=//p' .env.example | tail -n 1 | tr ',' ' '); do
    case ",$(env_get MODELS)," in *",$m,"*) ;; *) missing="$missing $m" ;; esac
  done
  if [ -n "$missing" ]; then
    echo "Note: model(s) available but not enabled in MODELS= in .env:$missing"
    echo "      To use them, set: MODELS=$(sed -n 's/^MODELS=//p' .env.example | tail -n 1)"
  fi
  return 0
}
# Value of KEY in .env (quotes stripped), or $2 if unset.
env_get() { local v; v=$(sed -n "s/^$1=//p" .env | tail -n 1 | tr -d "\"'\r"); echo "${v:-${2:-}}"; }
# Sets KEY=VALUE in .env (replacing or appending), without sed -i (differs on macOS).
env_set() {
  awk -v k="$1" -v v="$2" 'BEGIN{done=0} $0 ~ "^"k"=" {print k"="v; done=1; next} {print} END{if(!done) print k"="v}' .env > .env.tmp
  mv .env.tmp .env
}
data_dir() { env_get DATA_DIR ./data; }
# Absolute path of a directory, in the form `docker run -v` accepts (C:/... on Git Bash).
abs_path() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }

# Container engine: ENGINE=auto|docker|podman in .env. auto = Docker if its service
# answers, else Podman. Every container command below goes through ctr / compose.
E=""
init_engine() {
  local want=auto
  [ -f .env ] && want=$(env_get ENGINE auto)
  case "$want" in
    docker | podman) E=$want ;;
    *)
      if docker info >/dev/null 2>&1; then E=docker
      elif command -v podman >/dev/null 2>&1; then E=podman
      elif has_docker; then docker_problem; exit 1
      else die "neither Docker nor Podman is available - install one (see README)"; fi ;;
  esac
  if [ "$E" = docker ] && ! docker info >/dev/null 2>&1; then docker_problem; exit 1; fi
  if [ "$E" = podman ]; then
    # `podman compose` runs docker-compose against Podman's API socket. Use the
    # docker-compose program explicitly (podman-compose lacks flags used here).
    local p
    for p in "$HOME/.docker/cli-plugins/docker-compose" "$(command -v docker-compose 2>/dev/null || true)" \
      /usr/local/lib/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose \
      /usr/lib/docker/cli-plugins/docker-compose /usr/libexec/docker/cli-plugins/docker-compose; do
      if [ -n "$p" ] && [ -x "$p" ]; then export PODMAN_COMPOSE_PROVIDER="$p"; break; fi
    done
    if [ -z "${PODMAN_COMPOSE_PROVIDER:-}" ]; then
      echo "Error: Podman needs the docker-compose program. Install it for your user (no admin rights needed):" >&2
      echo "  mkdir -p ~/.docker/cli-plugins" >&2
      echo "  curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-\$(uname -m) \\" >&2
      echo "    -o ~/.docker/cli-plugins/docker-compose && chmod +x ~/.docker/cli-plugins/docker-compose" >&2
      exit 1
    fi
    export PODMAN_COMPOSE_WARNING_LOGS=false
    podman_network_fix
    systemctl --user is-active --quiet podman.socket 2>/dev/null \
      || systemctl --user enable --now podman.socket >/dev/null 2>&1 \
      || die "could not start Podman's API socket - run: systemctl --user enable --now podman.socket"
  fi
}
# Ubuntu's AppArmor profile for pasta (rootless Podman's default network helper)
# refuses Podman's stop signal, so removing the last container fails with
# "rootless netns: kill network process: permission denied". Use slirp4netns
# instead - a per-user Podman setting, no admin rights needed.
podman_network_fix() {
  local conf="${XDG_CONFIG_HOME:-$HOME/.config}/containers/containers.conf"
  [ -e /etc/apparmor.d/usr.bin.pasta ] || return 0
  grep -qs 'default_rootless_network_cmd' "$conf" && return 0
  if ! command -v slirp4netns >/dev/null 2>&1; then
    echo "Warning: Ubuntu's AppArmor blocks Podman from stopping its network helper (pasta)."
    echo "  Ask the admin to install slirp4netns: sudo apt-get install -y slirp4netns"
    return 0
  fi
  if grep -qs '^\[network\]' "$conf"; then
    echo "Warning: add  default_rootless_network_cmd = \"slirp4netns\"  under [network] in $conf"
    return 0
  fi
  mkdir -p "$(dirname "$conf")"
  printf '%s\n' "" "# Added by the ILD SemiSeg Tool (docker/manage.sh): Ubuntu's AppArmor stops" \
    "# Podman from stopping pasta, so use slirp4netns for rootless networking." \
    "[network]" 'default_rootless_network_cmd = "slirp4netns"' >> "$conf"
  systemctl --user restart podman.service >/dev/null 2>&1 || true
  echo "Podman: switched rootless networking to slirp4netns (in $conf)."
}
# Real Docker installed? (podman-docker installs a `docker` that is really Podman.)
has_docker() { command -v docker >/dev/null 2>&1 && ! docker --version 2>/dev/null | grep -qi podman; }
# Docker is installed but this user can't use it: say why and how to fix it.
docker_problem() {
  local err; err=$(docker info 2>&1 >/dev/null | head -3) || true
  echo "Docker is installed but can't be used by $(id -un) yet:" >&2
  echo "  ${err:-docker info failed}" >&2
  if echo "$err" | grep -qi 'permission denied'; then
    if getent group docker | grep -qw "$(id -un)"; then
      echo "You are in the docker group, but this login started before you were added." >&2
      echo "Log out and back in (or reboot). Quick fix for this terminal only: newgrp docker" >&2
    else
      echo "Add yourself to the docker group, then log out and back in:" >&2
      echo "  sudo usermod -aG docker \$USER" >&2
    fi
  elif echo "$err" | grep -qiE 'cannot connect|daemon running|no such file'; then
    echo "The Docker service isn't running. Start it (and at every boot):" >&2
    echo "  sudo systemctl enable --now docker" >&2
  fi
  echo "Then run ./manage.sh init again. (Or set ENGINE=podman in .env to use Podman instead.)" >&2
}
# Lets the admin pick Docker or Podman when both are installed (run by init);
# saved as ENGINE= in .env. With only one installed, that one is saved.
choose_engine() {
  local has_d="" has_p="" ans
  if [ "$(env_get ENGINE auto)" = auto ]; then
    has_docker && has_d=1
    command -v podman >/dev/null 2>&1 && has_p=1
    if [ -n "$has_d" ] && [ -n "$has_p" ] && [ -t 0 ]; then
      echo "Both Docker and Podman are installed. Which one should run the tool?"
      echo "  1) docker  - runs as root (needs admin rights or the docker group)"
      echo "  2) podman  - rootless: runs as your own user"
      printf "Choose 1 or 2 [1]: "; read -r ans
      case "$ans" in 2 | podman) env_set ENGINE podman ;; *) env_set ENGINE docker ;; esac
    elif [ -n "$has_d" ] && { [ -z "$has_p" ] || docker info >/dev/null 2>&1; }; then env_set ENGINE docker
    elif [ -n "$has_p" ]; then env_set ENGINE podman
    else die "neither Docker nor Podman is installed - see Installation in the README"
    fi
    echo "Container engine: $(env_get ENGINE) (ENGINE= in .env - change it there any time)"
  fi
  init_engine
}
ctr() { "$E" "$@"; }
# Under Podman, docker-compose is run directly against Podman's socket (what
# `podman compose` does too, minus its extra "Error: executing ..." line).
compose() {
  if [ "$E" = podman ]; then
    DOCKER_HOST="unix://${PODMAN_SOCKET:=$(podman info --format '{{.Host.RemoteSocket.Path}}')}" "$PODMAN_COMPOSE_PROVIDER" "$@"
  else docker compose "$@"; fi
}
ALPINE=docker.io/library/alpine:3.20

# The gateway's Dockerfile keeps its package and webpack caches between builds
# (RUN --mount=type=cache), which needs BuildKit - Docker's buildx plugin. The
# Ubuntu/Debian "docker.io" package comes without it, and Docker then falls
# back to the old builder, which fails on those lines. (Podman has it built in.)
need_buildkit() {
  [ "$E" = docker ] || return 0
  docker buildx version >/dev/null 2>&1 && return 0
  echo "Error: Docker's build plugin (buildx) is missing - the viewer build needs it." >&2
  if command -v apt-get >/dev/null 2>&1; then
    echo "  Install it:  sudo apt-get update && sudo apt-get install -y docker-buildx" >&2
    echo "  (with Docker's own packages instead: sudo apt-get install -y docker-buildx-plugin)" >&2
  elif command -v dnf >/dev/null 2>&1; then
    echo "  Install it:  sudo dnf install -y docker-buildx-plugin" >&2
  else
    echo "  Install it: https://docs.docker.com/go/buildx/" >&2
  fi
  echo "  Then run ./manage.sh build again." >&2
  exit 1
}
# Files a helper container creates: rootful Docker writes them as root, so hand
# them to the current user. (Rootless Podman's root already is the current user.)
chown_cmd() { [ "$E" = docker ] && echo "&& chown $(id -u):$(id -g) $1" || true; }

# Podman has no always-running service: containers come back after a reboot via
# the user's podman-restart service, and only if the user may "linger".
podman_boot() {
  [ "$E" = podman ] || return 0
  systemctl --user enable podman.socket podman-restart.service >/dev/null 2>&1 \
    || echo "Warning: could not enable podman-restart.service - containers won't start after a reboot."
  if [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
    if loginctl enable-linger "$(id -un)" 2>/dev/null; then
      echo "Enabled lingering: the site keeps running after you log out and starts after a reboot."
    else
      echo "Note: ask the server admin to run 'loginctl enable-linger $(id -un)' - until then"
      echo "      the site stops when you log out and doesn't start after a reboot."
    fi
  fi
}

# NEW_PASSWORD (optional) sets the password without a prompt, e.g. for scripted setup.
login_cli() { compose run --rm --no-deps ${NEW_PASSWORD:+-e NEW_PASSWORD} login python app.py "$@"; }

# ---- NVIDIA GPU check: what's missing, with the commands to install it ----
os_kind() { # mac | windows | wsl | linux-apt | linux-dnf | linux-other
  case "$(uname -s)" in
    Darwin) echo mac; return ;;
    MINGW* | MSYS* | CYGWIN*) echo windows; return ;;
  esac
  if grep -qi microsoft /proc/version 2>/dev/null; then echo wsl
  elif command -v apt-get >/dev/null 2>&1; then echo linux-apt
  elif command -v dnf >/dev/null 2>&1; then echo linux-dnf
  else echo linux-other; fi
}
# NVIDIA card present? PCI vendor 0x10de, class 0x03 (display) - works before any
# driver is installed. Windows/WSL have no PCI list here; their driver is the sign.
has_nvidia_hw() {
  local d
  for d in /sys/bus/pci/devices/*; do
    if [ "$(cat "$d/vendor" 2>/dev/null)" = 0x10de ]; then
      case "$(cat "$d/class" 2>/dev/null)" in 0x03*) return 0 ;; esac
    fi
  done
  command -v nvidia-smi >/dev/null 2>&1 || command -v nvidia-smi.exe >/dev/null 2>&1 || [ -e /usr/lib/wsl/lib/nvidia-smi ]
}
driver_ok() { nvidia-smi -L >/dev/null 2>&1 || nvidia-smi.exe -L >/dev/null 2>&1 || /usr/lib/wsl/lib/nvidia-smi -L >/dev/null 2>&1; }
toolkit_ok() { command -v nvidia-ctk >/dev/null 2>&1; }
# Podman finds the GPU through a CDI spec file (generated by the toolkit).
cdi_ok() { grep -qs 'nvidia.com/gpu' /etc/cdi/* /var/run/cdi/*; }
cdi_refresh_ok() { systemctl is-enabled --quiet nvidia-cdi-refresh.path 2>/dev/null; }
gpu_container_ok() {
  local flag="--gpus all"
  [ "$E" = podman ] && flag="--device nvidia.com/gpu=all"
  ctr run --rm $flag $ALPINE true >/dev/null 2>&1
}

# Prints the GPU status and, if an NVIDIA GPU can't be used yet, the install
# commands for this OS and engine. Returns 0 = ready, 1 = no NVIDIA GPU, 2 = fixable.
gpu_report() {
  local os n=0
  os=$(os_kind)
  step() { n=$((n + 1)); echo; echo "$n. $1"; }
  echo "== NVIDIA GPU check =="
  if [ "$os" = mac ]; then echo "macOS has no NVIDIA GPU support - the AI runs on the CPU."; return 1; fi
  if ! has_nvidia_hw; then echo "No NVIDIA GPU in this machine - the AI runs on the CPU."; return 1; fi
  if gpu_container_ok; then
    echo "OK: the NVIDIA GPU is ready for $E."
    if [ "$E" = podman ] && ! grep -qs 'nvidia.com/gpu' /etc/cdi/* && ! cdi_refresh_ok; then
      echo "Note: the GPU description is in /var/run/cdi, which is cleared at reboot. To keep it, an admin runs:"
      echo "   sudo systemctl enable --now nvidia-cdi-refresh.path nvidia-cdi-refresh.service"
    fi
    return 0
  fi

  echo "An NVIDIA GPU is in this machine, but $E can't use it yet - the AI would run on the"
  echo "CPU (minutes instead of seconds). Install what's missing below, in order. These need"
  echo "admin rights (sudo) - without them, send this list to your IT."

  if ! driver_ok; then
    step "NVIDIA driver (not installed or not working)"
    case "$os" in
      linux-apt)
        if command -v ubuntu-drivers >/dev/null 2>&1; then echo "   sudo ubuntu-drivers install"
        else echo "   sudo apt-get install -y nvidia-driver    # Debian: needs 'non-free' in apt sources"; fi
        echo "   sudo reboot" ;;
      linux-dnf)
        echo "   Follow https://docs.nvidia.com/datacenter/tesla/driver-installation-guide/ (RHEL/Rocky)"
        echo "   or on Fedora: sudo dnf install akmod-nvidia   # from RPM Fusion"
        echo "   then: sudo reboot" ;;
      wsl | windows)
        echo "   Install the NVIDIA driver for Windows: https://www.nvidia.com/Download/index.aspx"
        echo "   (WSL uses the Windows driver - never install one inside WSL), then restart Windows." ;;
      *) echo "   https://www.nvidia.com/Download/index.aspx, then reboot" ;;
    esac
  fi

  # Docker Desktop (Windows, or WSL using it) brings its own GPU support. Podman or
  # Docker Engine installed inside WSL need the toolkit in WSL, like Linux.
  if [ "$os" = windows ] || { [ "$os" = wsl ] && [ "$E" = docker ] \
      && docker info --format '{{.OperatingSystem}}' 2>/dev/null | grep -q "Docker Desktop"; }; then
    step "Docker Desktop: Settings -> General -> 'Use the WSL 2 based engine' must be on."
    echo; echo "Then run ./manage.sh check-gpu again."
    return 2
  fi

  if ! toolkit_ok; then
    step "NVIDIA Container Toolkit (lets containers use the GPU)"
    case "$os" in
      linux-apt | wsl) cat <<'EOF'
   curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey \
     | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
   curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list \
     | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' \
     | sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list
   sudo apt-get update && sudo apt-get install -y nvidia-container-toolkit
EOF
        ;;
      linux-dnf) cat <<'EOF'
   curl -fsSL https://nvidia.github.io/libnvidia-container/stable/rpm/nvidia-container-toolkit.repo \
     | sudo tee /etc/yum.repos.d/nvidia-container-toolkit.repo
   sudo dnf install -y nvidia-container-toolkit
EOF
        ;;
      *) echo "   https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html" ;;
    esac
  fi

  if [ "$E" = docker ]; then
    step "Connect the toolkit to Docker"
    echo "   sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker"
  elif [ "$os" = wsl ] && { ! toolkit_ok || ! cdi_ok; }; then
    step "Describe the GPU for Podman (CDI) - WSL variant, detected automatically"
    echo "   sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml"
    echo "   # re-run it after updating the NVIDIA driver on Windows"
  elif ! toolkit_ok || ! cdi_ok; then
    step "Describe the GPU for Podman (CDI) - kept up to date across reboots and driver updates"
    echo "   sudo systemctl enable --now nvidia-cdi-refresh.path nvidia-cdi-refresh.service"
    echo "   # toolkit older than 1.18 (no such service): sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml"
    echo "   #   and re-run that after every driver update"
  else
    step "Driver, toolkit and GPU description are all there, but a test container still can't use the GPU."
    echo "   See the error: $E run --rm --device nvidia.com/gpu=all $ALPINE true"
  fi
  echo
  echo "Then run ./manage.sh check-gpu again; once it says OK: ./manage.sh build && ./manage.sh up"
  echo "(build is needed once: the AI image for the GPU differs from the CPU one.)"
  return 2
}
# ---- end NVIDIA GPU check ----

# GPU=auto|yes|no in .env -> which compose files and torch build to use.
# The result is written back into .env (COMPOSE_FILE, TORCH_VARIANT) so plain
# `compose ...` commands behave the same as manage.sh.
resolve_gpu() {
  local want use gpu_file
  want=$(env_get GPU auto)
  case "$want" in
    yes) use=yes ;;
    no) use=no ;;
    *)
      if gpu_container_ok; then use=yes; else use=no; fi ;;
  esac
  if [ "$use" = yes ]; then
    # Docker asks for the GPU as `gpus: all`; Podman by its CDI name.
    if [ "$E" = podman ]; then gpu_file=docker-compose.podman-gpu.yml; else gpu_file=docker-compose.gpu.yml; fi
    env_set COMPOSE_FILE "docker-compose.yml:$gpu_file:$USERS_FILE"
    env_set TORCH_VARIANT cu130
    echo "AI backend: NVIDIA GPU"
  else
    env_set COMPOSE_FILE "docker-compose.yml:$USERS_FILE"
    env_set TORCH_VARIANT cpu
    echo "AI backend: CPU (no NVIDIA GPU available to $E - AI runs take minutes instead of seconds)"
    if [ "$want" != no ] && [ -z "${QUIET_GPU_HINT:-}" ] && [ "$(os_kind)" != mac ] && has_nvidia_hw; then
      echo
      echo "  !! WARNING: this machine has an NVIDIA GPU, but $E can't use it, so the AI"
      echo "  !! will run on the CPU (4-5x slower). Usually a skipped setup step:"
      echo "  !!   ./manage.sh check-gpu        shows which one, with the commands"
      echo "  !!   then: ./manage.sh build && ./manage.sh up"
      echo "  !! CPU on purpose? Set GPU=no in .env to hide this."
      echo
    fi
  fi
  env_set COMPOSE_PATH_SEPARATOR ":"
}
gpu_mode() { case "$(env_get COMPOSE_FILE)" in *gpu*) echo yes ;; *) echo no ;; esac; }

# Removes what is safe to lose (run by `up`, or `./manage.sh clean`): AI image
# caches not used for CACHE_DAYS days (re-downloaded from Orthanc when opened
# again), stopped containers of this tool, untagged images left by rebuilds, and
# the AI image variant (cpu/cu130) not in use. Never touches accounts, studies,
# saved segmentations, or the base images the next build reuses.
clean_up() {
  local days d n variant other
  days=$(env_get CACHE_DAYS 14); d=$(data_dir)
  # Per user cache folder: <series UID>.nii.gz (read on every AI run, so its access
  # time = last use) + <series UID>/ (the DICOM copy it was made from). Folder
  # times are useless here - any listing (e.g. a backup) touches them. A DICOM
  # folder without .nii.gz (interrupted download) goes by its own date. Runs in a
  # container: under Docker these files are root-owned. (busybox find ignores -atime.)
  n=0
  if [ -d "$d/monailabel/users" ]; then
    n=$(MSYS_NO_PATHCONV=1 ctr run --rm -v "$(abs_path "$d/monailabel/users"):/u" $ALPINE sh -c '
      now=$(date +%s); max=$(('"$days"' * 86400)); n=0
      for f in /u/*/*/[0-9]*.nii.gz; do
        [ -e "$f" ] || continue
        if [ $((now - $(stat -c %X "$f"))) -gt $max ]; then rm -rf "$f" "${f%.nii.gz}"; n=$((n + 1)); fi
      done
      for f in /u/*/*/[0-9]*; do
        [ -d "$f" ] && [ ! -e "$f.nii.gz" ] || continue
        if [ $((now - $(stat -c %Y "$f"))) -gt $max ]; then rm -rf "$f"; n=$((n + 1)); fi
      done
      echo $n' 2>/dev/null | tr -d ' \r' || echo 0)
  fi
  ctr container prune -f --filter label=com.docker.compose.project=ild-semiseg >/dev/null 2>&1 || true
  ctr image prune -f >/dev/null 2>&1 || true
  # Build cache: keep the most recently used 30 GB (the viewer's installed
  # packages and webpack cache - without them every build starts from scratch),
  # drop the rest so it can't fill the disk. Older Docker: --keep-storage.
  if [ "$E" = docker ]; then
    docker builder prune -f --max-used-space 30gb >/dev/null 2>&1 \
      || docker builder prune -f --keep-storage 30gb >/dev/null 2>&1 || true
  fi
  variant=$(env_get TORCH_VARIANT cpu); other=cpu
  [ "$variant" = cpu ] && other=cu130
  ctr image rm "ild-monailabel:$other" >/dev/null 2>&1 || true
  echo "Cleaned up: ${n:-0} cached scan file(s) unused for $days+ days, old images and stopped containers."
}

# Checks the model weights in backend/model/ (always there - mounted into the AI
# container as /app/backend/model) for the models in MODELS, so a missing file is
# reported with its real path instead of the AI backend failing on a path inside
# its container. Suggests a fix for common mix-ups; returns 1 if anything is missing.
# Model weights, laid out exactly like the Hugging Face release (HF_SUBDIR of
# HF_REPO), one file per model listed in MODELS:
#   model name      files under backend/model/
model_files() {
  local models=",$(env_get MODELS)," m
  for m in nnunet_lung:Lung nnunet_ild:ILD_raw nnunet_airways:Airways nnunet_lobes:Lobe; do
    case "$models" in *",${m%%:*},"*)
      for f in plans.json dataset.json checkpoint_best.pth; do echo "${m%%:*} nnUNet_weights/${m#*:}/$f"; done ;;
    esac
  done
  case "$models" in *,sam2_ild,*) echo "sam2_ild MedSAM2+nnUNet_weights/checkpoint_ild.pt" ;; esac
}

# Downloads the missing ones from Hugging Face (plain curl, so it works before
# anything is built; resumes an interrupted download). Files already there are
# never replaced. HF_TOKEN in .env is only needed if the repo is private.
fetch_models() {
  local base token code n=0 failed=0 model f
  command -v curl >/dev/null 2>&1 || die "curl is needed to download the model weights - install it (e.g. sudo apt install curl)"
  base="https://huggingface.co/$(env_get HF_REPO AIHNLab/ILD-SemiSegTool-private)/resolve/main/$(env_get HF_SUBDIR HuggingFace)"
  token=$(env_get HF_TOKEN)
  echo "Downloading missing model weights from $base ..."
  while read -r model f; do
    [ -s "$MODEL_DIR/$f" ] && continue
    mkdir -p "$(dirname "$MODEL_DIR/$f")"
    echo "  $f"
    code=$(curl -L --retry 3 -C - --progress-bar -w '%{http_code}' ${token:+-H "Authorization: Bearer $token"} \
      -o "$MODEL_DIR/$f.part" "$base/$(echo "$f" | sed 's/+/%2B/g')") || true
    if [ "$code" = 200 ] || [ "$code" = 206 ]; then
      mv "$MODEL_DIR/$f.part" "$MODEL_DIR/$f"; n=$((n + 1))
    else
      rm -f "$MODEL_DIR/$f.part"; failed=1
      case "$code" in
        401 | 403) echo "  !! no access ($code): the repo is private - set HF_TOKEN in .env to a Read token of an account with access"
          [ -n "$token" ] && echo "     (the HF_TOKEN in .env was refused - expired, or no access to $(env_get HF_REPO AIHNLab/ILD-SemiSegTool-private))"
          break ;;
        404) echo "  !! not found (404): $base/$f" ;;
        *) echo "  !! download failed (${code:-no connection}): $base/$f" ;;
      esac
    fi
  done <<EOF2
$(model_files)
EOF2
  echo "Downloaded $n file(s)."
  return "$failed"
}

MODEL_DIR=../backend/model
# Checks backend/model/ (mounted into the AI container as /app/backend/model)
# has every file of the models in MODELS; returns 1 if anything is missing.
check_models() {
  local n=0 model f
  while read -r model f; do
    [ -n "$f" ] || continue
    if [ -L "$MODEL_DIR/$f" ]; then
      n=$((n + 1)); echo "  - $model: backend/model/$f is a link - the container can't follow it; put the file itself there"
    elif [ ! -s "$MODEL_DIR/$f" ]; then
      n=$((n + 1)); echo "  - $model: missing backend/model/$f"
    fi
  done <<EOF2
$(model_files)
EOF2
  [ "$n" -eq 0 ] && { echo "Model weights: OK ($(env_get MODELS))"; return 0; }
  cat <<'EOF'
  Expected in the repo's backend/model/ folder - the same layout as the
  Hugging Face release (./manage.sh fetch-models downloads what's missing):
    nnUNet_weights/Lung/                  (nnunet_lung)
    nnUNet_weights/ILD_raw/               (nnunet_ild)
    nnUNet_weights/Airways/               (nnunet_airways)
    nnUNet_weights/Lobe/                  (nnunet_lobes)
        plans.json  dataset.json  checkpoint_best.pth
    MedSAM2+nnUNet_weights/checkpoint_ild.pt   (sam2_ild)
  Copy the weights there, or remove models you don't have from MODELS= in .env.
EOF
  return 1
}

# The address users open, from SITE_ADDRESS/ports in .env. With plain HTTP the
# host is this machine: the IP an SSH session came in on (reachable from the
# admin's own computer), else localhost.
app_url() {
  local site port host
  site=$(env_get SITE_ADDRESS :80)
  # A list (":80, https://192.168.1.50"): the HTTPS address is the main one.
  case "$site" in
    *,*)
      site=$(echo "$site" | tr ',' '\n' | sed 's/^ *//; s/ *$//' | grep -m1 '^https://' \
        || echo "$site" | cut -d, -f1) ;;
  esac
  case "$site" in
    :*)
      port=$(env_get HTTP_PORT 8080); host=localhost
      [ -n "${SSH_CONNECTION:-}" ] && host=$(echo "$SSH_CONNECTION" | awk '{print $3}')
      [ "$port" = 80 ] && echo "http://$host/" || echo "http://$host:$port/" ;;
    *)
      site=${site#https://}; site=${site%%/*}; port=$(env_get HTTPS_PORT 8443)
      [ "$port" = 443 ] && echo "https://$site/" || echo "https://$site:$port/" ;;
  esac
}

# Waits until the site answers, prints its address(es) and opens it in a browser:
# on the admin's own computer when in a VS Code remote terminal ($BROWSER), or on
# this machine's desktop. Nothing opens on a plain SSH session. OPEN_BROWSER=no
# in .env turns opening off.
show_url() {
  local url ip i opened=""
  url=$(app_url)
  for i in $(seq 30); do
    command -v curl >/dev/null 2>&1 || break
    curl -s -o /dev/null --max-time 2 -k "$url" 2>/dev/null && break
    sleep 1
  done
  echo
  echo "The app is at:  $url"
  # HTTPS with the gateway's own certificate (an IP address): each device
  # trusts it once by installing this certificate.
  case "$url" in
    https://[0-9]*) echo "Certificate for devices (install once, then the site is trusted): ${url}ca.crt" ;;
  esac
  case "$url" in
    http://localhost*)
      ip=$(hostname -I 2>/dev/null | awk '{print $1}')
      [ -n "$ip" ] && echo "From other devices: ${url/localhost/$ip}" ;;
  esac
  [ "$(env_get OPEN_BROWSER yes)" = no ] && return 0
  if [ -n "${BROWSER:-}" ]; then "$BROWSER" "$url" >/dev/null 2>&1 && opened=1
  elif [ "$(uname -s)" = Darwin ]; then open "$url" && opened=1
  elif command -v cmd.exe >/dev/null 2>&1; then cmd.exe /c start "" "$url" >/dev/null 2>&1 && opened=1
  elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 & opened=1
  fi
  [ -n "$opened" ] && echo "(opened in your browser)"
  return 0
}

# Writes one Orthanc service per account into users.generated.yml.
# A user's study folder. Under Docker, data/orthanc/ is root-owned (written by
# the containers or by restore), so create it from a container when we can't.
make_study_dir() {
  local d; d=$(data_dir)
  mkdir -p "$d/orthanc/$1" 2>/dev/null \
    || MSYS_NO_PATHCONV=1 ctr run --rm -v "$(abs_path "$d/orthanc"):/o" $ALPINE mkdir -p "/o/$1" \
    || die "could not create $d/orthanc/$1"
}

# Self sign-up (REGISTRATION_CODE in .env): a cron job runs `sync-users` every
# minute, which starts the study storage (own Orthanc) of new accounts. Added
# by `up` while a code is set, removed when it's empty.
signup_cron() {
  local tag current line
  tag="# ild-semiseg sync-users $(pwd)"
  if ! command -v crontab >/dev/null 2>&1; then
    [ -z "$(env_get REGISTRATION_CODE)" ] \
      || echo "Note: no cron here - after people sign up, run ./manage.sh sync-users (their storage starts then)."
    return 0
  fi
  current=$(crontab -l 2>/dev/null | grep -vF "$tag" || true)
  if [ -n "$(env_get REGISTRATION_CODE)" ]; then
    line="* * * * * cd '$(pwd)' && PATH='$PATH' XDG_RUNTIME_DIR=/run/user/$(id -u) ./manage.sh sync-users >/dev/null 2>&1 $tag"
    printf '%s\n%s\n' "$current" "$line" | sed '/^$/d' | crontab - \
      && echo "Self sign-up is on (/signup, invite code in .env); new accounts get their storage within a minute."
  elif crontab -l 2>/dev/null | grep -qF "$tag"; then
    printf '%s\n' "$current" | sed '/^$/d' | crontab -
  fi
}

generate_users() {
  local users u  # u local: callers (add-user, remove-user) keep their own $u
  users=$(login_cli list | awk '{print $1}' | tr -d '\r')
  {
    echo "# GENERATED by manage.sh from the account list - do not edit by hand."
    if [ -n "$users" ]; then echo "services:"; else echo "services: {}"; fi
    for u in $users; do
      cat <<EOF
  orthanc-$u:
    image: \${ORTHANC_IMAGE:-docker.io/orthancteam/orthanc:latest}
    restart: always
    logging:
      options: { max-size: "50m" }
    labels:
      ild.user: "$u"
    environment:
      ORTHANC__NAME: "$u"
      ORTHANC__AUTHENTICATION_ENABLED: "false"
      DICOM_WEB_PLUGIN_ENABLED: "true"
      ORTHANC_JSON: '{"OrthancExplorer2": {"UiOptions": {"EnableOpenInOhifViewer3": true, "OhifViewer3PublicRoot": "/ohif/", "EnableLinkToLegacyUi": false}}}'
    volumes:
      - \${DATA_DIR:-./data}/orthanc/$u:/var/lib/orthanc/db
EOF
    done
  } > "$USERS_FILE.tmp"
  mv "$USERS_FILE.tmp" "$USERS_FILE"
}

cmd=${1:-help}
shift || true
case "$cmd" in help | -h | --help | init) ;; *) init_engine ;; esac  # init picks the engine first
case "$cmd" in
  init)
    [ -f .env ] || { cp .env.example .env; echo "Created .env - review it (address, ports, models)."; }
    [ -f "$USERS_FILE" ] || echo "services: {}" > "$USERS_FILE"
    choose_engine
    QUIET_GPU_HINT=1 resolve_gpu
    echo; gpu_report || true; echo
    if ! check_models >/dev/null; then
      fetch_models || true
    fi
    check_models || echo "(Fix the weights in backend/model/ before ./manage.sh up - ./manage.sh fetch-models retries the download.)"; echo
    echo "Next: ./manage.sh build, then ./manage.sh add-user <name> --admin, then ./manage.sh up"
    ;;
  clean)
    need_env; clean_up
    ;;
  check-models)
    need_env; check_models || exit 1
    ;;
  fetch-models)
    need_env; fetch_models && check_models || exit 1
    ;;
  check-gpu)
    gpu_report || true
    ;;
  build)
    need_env; resolve_gpu; need_buildkit; compose build "$@"
    ;;
  up | start)
    need_env; echo "Checking model weights..."
    if ! check_models; then
      echo "Fetching the missing weights from Hugging Face..."
      fetch_models && check_models || die "model weights missing - see above (nothing was started)"
    fi
    ctr image inspect ild-gateway:latest >/dev/null 2>&1 || need_buildkit  # first start builds it
    resolve_gpu; generate_users; compose up -d --remove-orphans
    podman_boot
    signup_cron
    clean_up
    compose ps
    show_url
    ;;
  down | stop)
    need_env; compose down
    ;;
  dev)
    # Frontend development: the viewer from source with live reload, at
    # http://<this machine>:DEV_PORT/ (default 3300), in front of the running
    # gateway (login, studies, MONAI Label as usual). Ctrl+C stops it. When
    # done: ./manage.sh build gateway && ./manage.sh up.
    need_env
    dev_port=$(env_get DEV_PORT 3300)
    gateway_url="http://127.0.0.1:$(env_get HTTP_PORT 8080)"
    curl -s -o /dev/null --max-time 5 "$gateway_url/login" || die "the gateway isn't running at $gateway_url - start it first: ./manage.sh up"
    if [ "$E" = podman ]; then as_me="--userns=keep-id"; else as_me="--user $(id -u):$(id -g)"; fi
    tty=-i; [ -t 0 ] && tty=-it
    host=$(hostname -I 2>/dev/null | awk '{print $1}')
    echo "Viewer dev server: http://${host:-localhost}:$dev_port/  (log in there; it reloads when you save a file)"
    echo "First start installs the viewer's packages (10-20 min); later starts take about a minute."
    # shellcheck disable=SC2086
    ctr run --rm $tty --name ild-semiseg-viewer-dev --network host $as_me -e HOME=/tmp \
      -v "$(abs_path ../viewer)":/viewers -v "$(abs_path gateway)":/gateway:ro -w /viewers \
      -e GATEWAY_PROXY="$gateway_url" -e OHIF_PORT="$dev_port" -e PUBLIC_URL=/ohif/ \
      -e APP_CONFIG=config/ild-dev.js -e NODE_OPTIONS=--max-old-space-size=8192 \
      docker.io/library/node:20-bullseye sh -c '
        cp /gateway/app-config.js platform/app/public/config/ild-dev.js || exit 1
        if [ ! -f node_modules/.yarn-integrity ] || [ yarn.lock -nt node_modules/.yarn-integrity ]; then
          echo "Installing the viewer packages..."
          yarn install --frozen-lockfile --network-timeout 600000 || exit 1
        fi
        cd platform/app && exec yarn run dev'
    ;;
  restart)
    # Recreate rather than restart, so edited code files (e.g. backend/main.py) are picked up.
    need_env; compose up -d --force-recreate "$@"
    ;;
  status)
    need_env; compose ps
    echo
    if [ "$(gpu_mode)" = yes ]; then
      echo "GPU:"; nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total --format=csv,noheader 2>/dev/null \
        || compose exec -T monailabel nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total --format=csv,noheader || true
    else
      echo "AI backend runs on CPU."; ctr stats --no-stream $(compose ps -q monailabel) 2>/dev/null || true
    fi
    ;;
  logs)
    need_env; compose logs -f --tail=200 "$@"
    ;;
  progress)
    # Live AI output incl. progress bars. `logs` can't show these: they redraw one
    # line with \r and compose only prints complete lines. Ctrl-C only detaches.
    need_env; c=$(compose ps -q monailabel); [ -n "$c" ] || die "monailabel is not running"
    echo "Live AI backend output (progress bars appear while a run is active). Ctrl-C to stop watching."
    ctr attach --no-stdin --sig-proxy=false "$c"
    ;;
  user-logs)
    need_env; u=${1:?usage: user-logs NAME [SINCE, e.g. 2h]}; since=${2:-24h}
    echo "== Requests through the gateway (last $since; status >= 400 marked) =="
    compose logs --no-color --no-log-prefix --since "$since" gateway \
      | grep -F "\"user\":\"$u\"" | tail -n 40 \
      | sed -E 's/.*"ts":"([^"]+)".*"method":"([A-Z]+)".*"uri":"([^"]*)".*"status":([0-9]+).*/\1 \2 \3 -> \4/' \
      | awk '{ mark=($NF>=400)?"  <-- ERROR":""; print $0 mark }'
    echo; echo "== MONAI Label (AI) requests =="
    compose logs --no-color --no-log-prefix --since "$since" monailabel | grep -F "user=$u " | tail -n 40 || true
    echo; echo "== Login attempts =="
    compose logs --no-color --no-log-prefix --since "$since" login | grep -F "user=$u " | tail -n 20 || true
    echo; echo "== Their Orthanc (orthanc-$u) =="
    compose ps "orthanc-$u" 2>/dev/null || echo "orthanc-$u is not running"
    compose logs --no-color --no-log-prefix --since "$since" "orthanc-$u" 2>/dev/null | grep -iE "error|warn" | tail -n 20 || true
    ;;
  add-user)
    need_env; u=${1:?usage: add-user NAME [--admin]}
    login_cli add-user "$@"
    generate_users
    make_study_dir "$u"
    compose up -d "orthanc-$u"
    echo "User '$u' can now log in."
    ;;
  passwd)
    need_env; login_cli passwd "${1:?usage: passwd NAME}"
    ;;
  remove-user)
    need_env; u=${1:?usage: remove-user NAME}
    compose rm -sf "orthanc-$u" || true
    login_cli remove-user "$u"
    generate_users
    echo "Removed '$u'. Their studies are kept in $(data_dir)/orthanc/$u - delete that folder to erase them."
    ;;
  list-users)
    need_env; login_cli list
    ;;
  sync-users)
    # Starts the study storage of accounts that don't have it yet (made by
    # self sign-up). Run every minute by cron while sign-up is on; does
    # nothing (in about a second) when there's no new account.
    need_env
    exec 9>"/tmp/ild-semiseg-sync-users-$(id -u).lock"
    command -v flock >/dev/null 2>&1 && { flock -n 9 || exit 0; }  # the previous run is still busy
    users=$(compose exec -T login python app.py list 2>/dev/null | awk '{print $1}' | tr -d '\r' || true)
    [ -n "$users" ] || users=$(login_cli list | awk '{print $1}' | tr -d '\r')
    missing=""
    for u in $users; do
      grep -q "^  orthanc-$u:" users.generated.yml 2>/dev/null || missing="$missing $u"
    done
    [ -n "$missing" ] || exit 0
    generate_users
    for u in $missing; do
      make_study_dir "$u"
      compose up -d "orthanc-$u"
      echo "$(date '+%F %T') study storage started for new account '$u'"
    done
    ;;
  backup)
    need_env; d=$(data_dir); mkdir -p backups; name="ild-backup-$(date +%Y%m%d-%H%M).tar.gz"
    echo "Pausing the study stores briefly for a consistent copy..."
    orthancs=$(compose ps --services | grep '^orthanc-' || true)
    if [ -n "$orthancs" ]; then
      compose stop $orthancs
      # Restart them however this ends, even if the backup fails.
      trap 'echo "Restarting the study stores..."; compose start $orthancs >/dev/null' EXIT
    fi
    # The containers write their data as root, so archive it from a container
    # (as root) too, then hand the file to the current user. The AI backend's
    # image caches (*.dcm copies, *.nii.gz) are re-downloaded from Orthanc when
    # needed - Orthanc's own store (no .dcm names) holds the originals.
    # Archive layout: data/... plus .env (the settings, for rebuilding on a new
    # machine). Both are mounted under /src since busybox tar takes only one -C.
    MSYS_NO_PATHCONV=1 ctr run --rm \
      -v "$(abs_path "$d"):/src/data:ro" -v "$(abs_path .)/.env:/src/.env:ro" -v "$(abs_path backups):/backups" $ALPINE \
      sh -c "tar -czf /backups/$name.part --exclude='*.nii.gz' --exclude='*.dcm' -C /src data .env \
             && mv /backups/$name.part /backups/$name $(chown_cmd /backups/$name)" \
      || { rm -f "backups/$name.part"; die "backup failed - nothing was written"; }
    echo "Backup written: backups/$name ($(du -h "backups/$name" | cut -f1))"
    ;;
  restore)
    need_env; f=${1:?usage: restore BACKUP_FILE (e.g. backups/ild-backup-20261110-2226.tar.gz)}
    [ -f "$f" ] || die "no such file: $f"
    d=$(data_dir); stamp=$(date +%Y%m%d-%H%M%S); old="${d%/}.before-restore-$stamp"
    echo "This replaces ALL current data - accounts, studies, saved segmentations - with $f."
    echo "Everything is stopped meanwhile. The current data is kept in $old, in case you need it back."
    printf "Type 'restore' to continue: "; read -r ans
    [ "$ans" = restore ] || die "cancelled - nothing changed"
    compose down
    if [ -d "$d" ]; then mv "$d" "$old"; fi
    mkdir -p "$d"
    # Unpack as root (the containers' files are root-owned). The backup's settings
    # file is put aside as .env.from-backup - the current .env stays in use.
    # Older backups have the data at the top level instead of under data/.
    MSYS_NO_PATHCONV=1 ctr run --rm \
      -v "$(abs_path "$d"):/out/data" -v "$(abs_path "$(dirname "$f")"):/b:ro" -v "$(abs_path .):/cfg" $ALPINE \
      sh -c "F='/b/$(basename "$f")'; \
             if tar -tzf \"\$F\" | grep -q '^data/'; then tar -xzf \"\$F\" -C /out; else tar -xzf \"\$F\" -C /out/data; fi \
             && if [ -f /out/.env ]; then cp /out/.env /cfg/.env.from-backup $(chown_cmd /cfg/.env.from-backup); fi" \
      || die "unpacking failed - your previous data is untouched in $old (move it back to $d to undo)"
    echo "Restored. Starting everything..."
    "$0" up
    echo
    echo "Done. Check that logins, studies and saves look right, then delete the old copy:"
    echo "  $E run --rm -v \"$(abs_path "$(dirname "$old")")\":/p $ALPINE rm -rf \"/p/$(basename "$old")\""
    [ -f .env.from-backup ] && echo "The backup's settings are in .env.from-backup (only needed when moving to a new machine)."
    ;;
  help | *)
    cat <<'EOF'
Usage: ./manage.sh <command>

Setup
  init                      create .env from .env.example (edit it afterwards)
  build                     build the images (first time, or after code updates)
  up                        start / update everything
  down                      stop everything

Users
  add-user NAME [--admin]   create a login + that user's own study store
  passwd NAME               change a password (logs them out on all devices)
  remove-user NAME          remove a login (their studies stay on disk)
  sync-users                start the study storage of new self-signed-up accounts
                            (run every minute by cron while REGISTRATION_CODE is set)
  list-users                show all accounts

Monitoring
  status                    containers + GPU (or CPU) use at a glance
  check-models              are the model weights in backend/model/ complete?
  fetch-models              download missing model weights from Hugging Face (also done by init/up)
  check-gpu                 is the NVIDIA GPU usable? if not, what to install
  logs [SERVICE]            follow logs (gateway, login, monailabel, orthanc-NAME)
  progress                  watch AI runs live, with progress bars
  user-logs NAME [SINCE]    everything about one user's recent activity/errors
  restart [SERVICE]         restart one service (or all)
  dev                       frontend development: the viewer from source with live
                            reload on port DEV_PORT (3300), using the running gateway
  clean                     remove stale caches/old images (also done by up)
  backup                    archive accounts, studies, saves and .env into backups/
  restore FILE              replace all data with a backup (current data is kept aside)
EOF
    ;;
esac
